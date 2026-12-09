"use dough";
// Bun.file and Bun.write
import { Filling, latin1, sys, utf8Length } from "dough";
import { isatty } from "node:tty";
import { isSwitchedOn } from "../../../bun/sys/switches.ts";
import * as calls from "../../../bun/sys/calls.ts";
import type { Descriptor, Errno } from "dough";
import { byExtension } from "../../../bun/http/mime.ts";
import { Queue } from "../../../bun/net/queue.ts";
import { IS_DIRECTORY, IS_IRREGULAR } from "../../../bun/sys/copy-blob.ts";
import * as Disk from "../../../bun/sys/disk.ts";
import { errand, Op, takeBytes } from "../../../bun/sys/errands.ts";
import type { Errand } from "../../../bun/sys/errands.ts";
import { LARGEST_ROOM, leave } from "../../../bun/sys/rooms.ts";
import { runBriefly, runElsewhere } from "../../../bun/sys/pool.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { carried, dataAt, fromEntered, noteWritten, toWrite } from "../carried.ts";
import type { Carried } from "../carried.ts";
import { records } from "../compiled.ts";
import { isPath } from "../disk.ts";
import { Awaiting, copyInto, isLikelyBrief, isOneOfMany, mayWait, readsAtOnce } from "../disk-later.ts";
import { Alarm } from "../loop.ts";
import { Handle, handleOf, succeeded } from "../processes.ts";
import { addTo } from "../streams/direct.ts";
import { ReadableObject, Supply } from "../streams/readable.ts";
import { errorOfSystem, errorWithCode, expose } from "../system.ts";
import { blobFrom, BlobObject, FileFacts, FileKind, FileStore, UNKNOWN } from "./blob.ts";
import { Remote, remotes } from "./remote.ts";
import { alreadyUsed, Message } from "./body.ts";
import { FileSink, hasFailed, isReady, madeAbove, Opening, openingIn, sinkObject } from "./file-sink.ts";
import { TO_WRITE, TRUNCATE, withNumber } from "./file-sink.ts";
import { files, isBinary, newError, newUint8Array, option, promiseOf, refuse, rejected, resolved } from "./shared.ts";
import { fulfilledLater, rejectedLater, systemError, then, withBytes } from "./shared.ts";
import { eachGlobal, former } from "../renewal.ts";

const ENOENT = -2;
const SHORT = 262144;
const LONG = 8 << 20;

class Arrival extends Alarm {
  readonly promise: JSPromise = E.newPromise();

  constructor(private readonly of: Chunks) {
    super();
  }

  ring(): void {
    this.promise.resolve(promiseOf(() => this.of.afterWaiting()));
  }
}

const piece = new Uint8Array(65536);

export class Chunks extends Supply {
  private handle: Handle | null = null;
  private isRegular = false;
  private isPipe = false;
  private blocks = false;
  /** Who else has the descriptor may get there first. */
  awaitsLoop = true;
  /** An error that is pending stays with the descriptor. */
  leavesErrors = false;
  /** Opening a FIFO lets its writer go on, and closing it at once would break that pipe. */
  waitsForWriter = false;
  private at: int;
  private most = SHORT;
  private holds = true;
  private flows = true;
  private arrival: Arrival | null = null;

  constructor(
    private readonly blob: BlobObject,
    private readonly file: FileStore,
    private left: int,
  ) {
    super(blob);
    this.at = blob.offset;
  }

  private open(): Handle {
    const opened = this.file.open();
    if (typeof opened === "number" && this.file.isByNumber) throw withNumber(systemError(opened, "fcntl", ""), this.file.fd);
    const format = typeof opened === "number" ? undefined : FileFacts.of(opened)?.kind;
    this.isRegular = format === FileKind.Regular;
    this.isPipe = format === FileKind.Pipe;
    this.awaitsLoop &&= this.left > 0 && typeof opened !== "number" && (this.isPipe || format === FileKind.Socket || isatty(opened.number));
    if (typeof opened !== "number") this.blocks = !this.isRegular && (sys.getFlags(opened, 3) & 0o4000) === 0;
    const handle = (this.handle = handleOf(opened, "open", this.file.path) as Handle);
    handle.waiting.reference(this.holds);
    if (format !== FileKind.Directory) return handle;
    this.cancel();
    throw systemError(-21, "fstat", "");
  }

  start(): void {
    this.open();
  }

  isOver(): boolean {
    return this.left === 0;
  }

  reference(yes: boolean): void {
    this.holds = yes;
    this.handle?.waiting.reference(yes);
  }

  canPause(): boolean {
    return true;
  }

  flow(yes: boolean): void {
    if (this.handle === null || this.flows === yes) return;
    this.flows = yes;
    this.handle.waiting.once(false, yes ? this.arrival : null);
  }

  private fromFile(fd: Descriptor): Uint8Array | Errno {
    const room = new Filling(E.byteCount(Math.min(this.left, this.most)));
    const n = calls.fill(room, fd, this.at);
    this.at += room.length;
    this.most = 2 * SHORT;
    return n < 0 ? Math.max(n, -4095) : room.take();
  }

  private fromPipe(fd: Descriptor): Uint8Array | Errno {
    if (this.blocks && !isReady(fd, 1)) return Disk.AGAIN;
    const n = calls.read(fd, piece.subarray(0, Math.min(this.left, piece.length)));
    if (n === 0 && this.isPipe && !isReady(fd, 1)) return Disk.AGAIN;
    return n < 0 ? Math.max(n, -4095) : piece.slice(0, n);
  }

  private nothing(fd: Descriptor): Uint8Array | Errno {
    return this.waitsForWriter && !isReady(fd, 1) ? Disk.AGAIN : new Uint8Array(0);
  }

  afterWaiting(): JS {
    const fd = this.leavesErrors ? (this.handle?.waiting.descriptor() ?? null) : null;
    if (fd === null || !hasFailed(fd)) return this.next();
    this.cancel();
    throw errorOfSystem(E.realm.errorProto, "Unknown Error, epoll_ctl", "", "", "epoll_ctl", "", 0);
  }

  next(): JS {
    const { waiting } = this.handle ?? this.open();
    const fd = waiting.descriptor();
    if (fd === null) return null;
    this.arrival = null;
    const waits = !this.flows || this.awaitsLoop;
    this.awaitsLoop = false;
    const chunk = waits ? Disk.AGAIN : this.left === 0 ? this.nothing(fd) : this.isRegular ? this.fromFile(fd) : this.fromPipe(fd);
    if (typeof chunk === "number" && chunk === Disk.AGAIN) {
      const arrival = (this.arrival = new Arrival(this));
      if (this.flows) waiting.once(false, arrival);
      return arrival.promise;
    }
    if (typeof chunk === "number" || chunk.length === 0) this.cancel();
    if (typeof chunk === "number") return succeeded(chunk, "read", this.file.path);
    this.left -= chunk.length;
    if (this.left === 0) this.cancel();
    return chunk.length === 0 ? null : newUint8Array(chunk);
  }

  cancel(): void {
    this.handle?.waiting.take()?.[Symbol.dispose]();
  }

  isReadOnce(): boolean {
    return !this.file.isRepeatable;
  }
}

class Whole extends E.Reaction {
  readonly promise: JSPromise = E.newPromise();
  private readonly all = new Queue();

  constructor(private readonly chunks: Chunks) {
    super();
  }

  private take(first: JS): void {
    for (let chunk = first; ; chunk = this.chunks.next()) {
      if (chunk instanceof JSPromise) return chunk.react(this);
      if (chunk === null) return this.promise.fulfill(newUint8Array(this.all.take()));
      if (chunk !== undefined) addTo(this.all, chunk);
    }
  }

  settled(value: JS, isRejected: boolean): void {
    if (isRejected) this.promise.reject(value);
    else
      E.attempt(
        () => this.take(value),
        thrown => this.promise.reject(thrown),
      );
  }
}

/** Of what can keep us waiting, and is open as `fd` */
export function readAll(blob: BlobObject, fd: i32, waitsForWriter: boolean): JSPromise {
  const chunks = new Chunks(blob, new FileStore("", fd), blob.size);
  chunks.leavesErrors = true;
  chunks.awaitsLoop = false;
  chunks.waitsForWriter = waitsForWriter;
  const whole = new Whole(chunks);
  whole.settled(undefined, false);
  return whole.promise;
}

function bytesFrom(e: Own<Errand>): JS {
  return e.result < 0 ? succeeded(e.result, e.call, e.path) : e.asText ? e.text : newUint8Array(takeBytes(e));
}

function readDescribed(blob: BlobObject, path: string, facts: BigInt64Array): JS {
  if (facts.length < 32 || ((facts[3] >> 32n) & 0o170000n) !== 0o100000n || facts[5] <= 0n) {
    const all = blob.read();
    return all instanceof JSPromise ? all : newUint8Array(all);
  }
  const size = Math.min(Number(facts[5]), UNKNOWN) as int;
  const e = errand(Op.ReadPart, "open", path);
  e.at = Math.min(blob.offset, size);
  e.room = new Filling(E.byteCount(Math.min(size - e.at, blob.size)));
  return later(e, bytesFrom);
}

function later(e: Own<Errand>, finish: Own<(e: Own<Errand>) => JS>): JSPromise {
  const promise = E.newPromise();
  runElsewhere(e, new Awaiting(promise, finish));
  return promise;
}

function readInLine(blob: BlobObject, e: Own<Errand>): JSPromise {
  const promise = E.newPromise();
  const finish = (e: Own<Errand>): JS => {
    if (!e.tries) return bytesFrom(e);
    const all = readSoon(blob, e.path, e.asText, false);
    return all instanceof JSPromise ? all : newUint8Array(all);
  };
  e.tries = true;
  runBriefly(e, new Awaiting(promise, finish), true);
  return promise;
}

/** The promise may be for a string, if that is `asText`. */
export function readSoon(blob: BlobObject, path: string, asText: boolean = false, mayLineUp: boolean = true): Uint8Array | JSPromise {
  const e = errand(Op.ReadPart, "open", path);
  e.asText = asText;
  e.at = blob.offset;
  e.count = blob.size;
  e.most = E.MAX_BYTE_LENGTH;
  if (mayLineUp && isOneOfMany() && isLikelyBrief()) return readInLine(blob.copy(), e);
  if (readsAtOnce(e)) {
    if (e.result === -12) E.throwRange("Out of memory");
    const { result, call } = e;
    return result < 0 ? rejectedLater(() => systemError(result, call, path)) : fulfilledLater(newUint8Array(takeBytes(e)));
  }
  if (e.room !== null || e.asText) return later(e, bytesFrom);
  if (mayWait()) return blob.read();
  e.asText = asText;
  if (mayLineUp) return readInLine(blob.copy(), e);
  const kept = blob.copy();
  return later(errand(Op.Describe, "open", path), e => readDescribed(kept, path, e.facts));
}

class How implements Value {
  constructor(
    readonly makesPath: boolean,
    /** -1 if none is given */
    readonly mode: int = -1,
  ) {}

  modeOr(usual: u32): u32 {
    return this.mode < 0 ? usual : this.mode & 0o777;
  }
}

function writable(blob: BlobObject): FileStore {
  if (blob.store === null) throw newError("Cannot write to a detached Blob");
  return blob.file ?? refuse("Cannot write to a Blob backed by bytes, which are always read-only");
}

function openToWrite(file: FileStore, mode: u32, how: How): Descriptor | Errno {
  if (file.isByNumber) return file.open();
  const opened = Disk.open(file.path, TO_WRITE, mode);
  if (typeof opened !== "number") return opened;
  if (typeof opened !== "number" || opened !== ENOENT || !how.makesPath || madeAbove(file.path) < 0) return opened;
  return Disk.open(file.path, TO_WRITE, 0o666);
}

function writeElsewhere(path: string, bytes: Uint8Array, how: How, text: string = ""): JSPromise {
  const e = errand(Op.WriteFile, "open", path, TO_WRITE | TRUNCATE, 0o666);
  if (how.makesPath && Disk.regularSizeAt(path, true) === ENOENT) madeAbove(path);
  copyInto(e, bytes);
  e.text = text;
  e.asText = text !== "";
  return later(e, e => (leave(takeBytes(e)), succeeded(e.result, e.call, e.call === "open" ? e.path : "")));
}

function writeTheRest(fd: Own<Descriptor>, format: int, bytes: Uint8Array): JSPromise {
  const sink = FileSink.over(handleOf(fd, "open") as Handle, format);
  const done = sink.whenClosed();
  sink.write(bytes);
  sink.close();
  return done;
}

class RoomAgain extends Alarm {
  readonly promise: JSPromise = E.newPromise();

  constructor(
    private readonly handle: Handle,
    private readonly written: JS,
  ) {
    super();
  }

  ring(): void {
    this.handle.waiting.take()?.[Symbol.dispose]();
    this.promise.resolve(this.written);
  }
}

/** Scripts count on room in the pipe. */
function onceThereIsRoom(file: FileStore, written: JS): JS {
  const opened = file.open();
  if (typeof opened === "number") return written;
  if (isReady(opened, 4)) return opened[Symbol.dispose](), written;
  const handle = handleOf(opened, "open") as Handle, room = new RoomAgain(handle, written);
  handle.waiting.once(true, room);
  return room.promise;
}

function emptied(path: string): int {
  const opened = Disk.open(path, 0o4001, 0);
  if (typeof opened === "number") return opened;
  using fd = opened;
  return calls.resize(fd, 0);
}

function writeNothing(file: FileStore, how: How): JS {
  const { path } = file;
  if (file.isByNumber) {
    const opened = file.open();
    if (typeof opened === "number") return rejected(systemError(opened, "ftruncate", ""));
    using fd = opened;
    const result = calls.resize(fd, 0);
    return result < 0 ? rejected(systemError(result, "ftruncate", "")) : resolved(0);
  }
  const result = emptied(path);
  if (result >= 0) return resolved(0);
  const isMissing = result === ENOENT || result === -1;
  if (!isMissing || !how.makesPath || !path.includes("/")) return rejected(systemError(isMissing ? ENOENT : result, "truncate", path));
  const above = madeAbove(path);
  if (above < 0) return rejected(systemError(above, "mkdir", path));
  const made = Disk.open(path, 0o1100, how.modeOr(0o666));
  if (typeof made === "number") return rejected(systemError(made, "open", path));
  made[Symbol.dispose]();
  return resolved(0);
}

/** `isQuick`: what Bun does at once */
function writeBytes(file: FileStore, bytes: Uint8Array, how: How, isQuick: boolean): JS {
  const { path, isByNumber } = file;
  if (bytes.length === 0 && !isQuick) return writeNothing(file, how);
  const first = isQuick && isByNumber && bytes.length > 0 ? calls.writeNumber(file.fd, bytes) : -1;
  if (first === bytes.length) return resolved(first);
  const isLong = bytes.length >= LONG || (bytes.length >= SHORT && !mayWait());
  const mayBlock = !isQuick && !isByNumber && Disk.regularSizeAt(path, true) === Disk.AGAIN;
  if (mayBlock || (isLong && !isByNumber)) return writeElsewhere(path, bytes, how);
  const opened = openToWrite(file, isQuick ? 0o664 : 0o666, bytes.length === 0 ? new How(false) : how);
  if (typeof opened === "number") {
    if (bytes.length === 0 && (isByNumber || opened === ENOENT)) return isByNumber ? resolved(0) : writeNothing(file, how);
    const call = isByNumber ? "write" : "open";
    const failure: Errno = opened;
    return isQuick && failure !== ENOENT ? rejected(systemError(failure, call, path)) : rejectedLater(() => systemError(failure, call, path));
  }
  const format = isQuick ? FileKind.Regular : (FileFacts.of(opened)?.kind ?? FileKind.Regular);
  if (format !== FileKind.Regular) {
    const isKnown = isByNumber && file.facts !== null, done = writeTheRest(opened, format, bytes);
    return isKnown ? then(done, written => onceThereIsRoom(file, written)) : done;
  }
  let n = Math.max(first, 0);
  let count = 1;
  while (n < bytes.length && (count > 0 || count === -4)) n += Math.max((count = calls.write(opened, bytes.subarray(n))), 0);
  if (count === Disk.AGAIN) {
    const rest = writeTheRest(opened, FileFacts.of(opened)?.kind ?? FileKind.Pipe, bytes.subarray(n));
    return then(resolved(rest), more => n + E.toNumber(more));
  }
  using fd = opened;
  if (count >= 0 && (!isByNumber || n === 0)) calls.resize(fd, n);
  const last = count;
  return last >= 0 ? resolved(n) : isQuick ? rejected(systemError(last, "write", path)) : rejectedLater(() => systemError(last, "write", ""));
}

function refusal(message: string, errno: u8, path: string): JSObject {
  return errorOfSystem(E.realm.errorProto, message, "", path, "fstat", "", errno);
}

function copy(from: FileStore, to: BlobObject, target: FileStore, how: How): JSPromise {
  const e = errand(Op.CopyContents, "open", from.path, 0, how.modeOr(0o666));
  const format = (target.isByNumber && target.fd <= 2 ? target.look() : target.facts)?.kind ?? FileKind.Regular;
  const flag = (yes: boolean): i64 => (yes ? 1n : 0n);
  e.other = target.path;
  e.at = to.offset;
  e.count = to.size;
  const isByHand = isSwitchedOn("BUN_CONFIG_DISABLE_COPY_FILE_RANGE");
  const flags = [how.mode >= 0, format === FileKind.Pipe, format === FileKind.Regular, isByHand].map(flag);
  e.facts = new BigInt64Array([BigInt(from.fd), BigInt(target.fd), ...flags]);
  return later(e, ({ result, call, how: isAtTarget }) => {
    if (result === IS_DIRECTORY) throw refusal("That doesn't work on folders", 21, from.path);
    if (result === IS_IRREGULAR) throw refusal("Non-regular files aren't supported yet", 95, from.path);
    if (result === ENOENT && isAtTarget === 1 && how.makesPath && madeAbove(target.path) >= 0) return copy(from, to, target, new How(false, how.mode));
    if (result >= 0) return result;
    const failure = systemError(result, call, isAtTarget === 1 ? target.path : call === "open" ? from.path : "");
    if (from.path !== "" && !failure.hasOwn("path")) failure.append("path", from.path, P.All);
    throw failure;
  });
}

function writeStream(file: FileStore, stream: ReadableObject, how: How): JS {
  if (stream.isUnusable) return rejected(alreadyUsed("Body already used"));
  return promiseOf(() => FileSink.to(new Opening(file.path, file.fd, !file.isByNumber, how.makesPath, how.modeOr(0o664))).pipe(stream));
}

/**
 * It takes the destination, the data, whether to make the path and the mode, and returns undefined if the data are no `Bun.Archive`.
 * Without a destination it promises the bytes.
 */
export const archives = { write: undefined as JS };
eachGlobal<JS>(it => former(archives.write, (archives.write = it)), () => undefined);

function writeAny(to: BlobObject, file: FileStore, data: JS, how: How, mayBeQuick: boolean): JS {
  if (typeof data === "string" && data.length >= LARGEST_ROOM && !file.isByNumber && !mayWait()) return writeElsewhere(file.path, new Uint8Array(0), how, data);
  if (typeof data === "string") return withBytes(data, bytes => writeBytes(file, bytes, how, mayBeQuick && data.length < SHORT));
  if (isBinary(data)) return withBytes(data, bytes => writeBytes(file, bytes, how, mayBeQuick && bytes.length < SHORT));
  if (data instanceof ReadableObject) return writeStream(file, data, how);
  if (data instanceof Message) {
    const body = data.take();
    return body instanceof JSPromise ? body : writeAny(to, file, body, how, false);
  }
  const mayBeArchive = archives.write !== undefined && !(data instanceof BlobObject);
  const written = mayBeArchive ? E.callWith(archives.write, undefined, [to, data, how.makesPath, how.mode]) : undefined;
  if (written !== undefined) return written;
  const blob = data instanceof BlobObject ? data : blobFrom(data, false);
  const source = blob.file;
  if (blob.remote !== null) return writeStream(file, blob.toStream(), how);
  return source === null ? writeBytes(file, blob.view(), how, false) : copy(source, to, file, how);
}

const expectData = (data: JS, name: string): void => {
  if (data == null) refuse(name + "(pathOrFdOrBlob, data) expects data to write: a string, ArrayBuffer, TypedArray, Blob, Response or Request");
};

function write(to: BlobObject, data: JS, makes: JS, mode: int, isBlob: boolean): JS {
  const file = writable(to);
  if (makes === true && isBlob && file.isByNumber) refuse("Cannot create a directory for a file descriptor");
  const refusal = file.isByNumber ? 1 : toWrite(fromEntered(file.path));
  if (refusal < 0) return rejected(systemError(refusal, "open", file.path));
  if (!file.isByNumber) file.forget(), noteWritten(file.path);
  return writeAny(to, file, data, new How(makes !== false, mode), to.offset === 0);
}

export function writeBlob(to: BlobObject, from: BlobObject, makesPath: boolean, mode: int): JS {
  return writeAny(to, writable(to), from, new How(makesPath, mode), false);
}

export function writeToBlob(blob: BlobObject, args: Args): JS {
  const options = args.at(1);
  if (blob.remote === null) writable(blob);
  expectData(args.at(0), "blob.write");
  if (options != null && !(options instanceof JSObject)) refuse("Expected options to be a object for 'write'.");
  const makes = options == null ? undefined : option(options, "createPath");
  if (makes != null && makes !== "" && typeof makes !== "boolean") refuse("Expected options.createPath to be a boolean for 'write'.");
  const type = options == null ? undefined : option(options, "type");
  if (type != null && typeof type !== "string") refuse("Expected options.type to be a string for 'write'.");
  if (type != null && type !== "") blob.setLongType(type);
  return blob.remote?.write(blob, args.at(0), options) ?? write(blob.copy(), args.at(0), makes, -1, true);
}

function modeIn(options: JSObject): int {
  const mode = option(options, "mode");
  if (mode == null) return -1;
  if (typeof mode !== "number") refuse("options.mode must be a number");
  if (mode > -1 && mode < 512) return mode & 0o777;
  if (mode !== mode) return 0;
  const message = 'The value of "mode" is out of range. It must be >= 0 and <= 511. Received ' + Math.trunc(mode);
  throw errorWithCode(E.realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

export function writeTo(to: JS, data: JS, options: JS): JS {
  const blob = to instanceof BlobObject ? to.copy() : (remoteAt(to, undefined) ?? new BlobObject(storeFor(to, true)));
  if (blob.remote === null) writable(blob);
  if (options != null && !(options instanceof JSObject)) refuse("options must be an object");
  const makes = options == null ? undefined : option(options, "createPath");
  if (makes != null && makes !== "" && typeof makes !== "boolean") refuse("options.createPath must be a boolean");
  const mode = options == null ? -1 : modeIn(options);
  expectData(data, "Bun.write");
  return blob.remote?.write(blob, data, options) ?? write(blob, data, makes, mode, to instanceof BlobObject);
}

export function writerOf(blob: BlobObject, options: JS): JS {
  if (options != null && !(options instanceof JSObject)) refuse("options must be an object or undefined");
  if (blob.store instanceof Remote) return blob.store.writer(blob, options);
  const file = writable(blob);
  const trouble = openingIn(options);
  if (trouble instanceof JSObject) throw trouble;
  return sinkObject(FileSink.to(new Opening(file.path, file.fd)));
}

function remoteAt(v: JS, options: JS): BlobObject | null {
  const url = isBinary(v) ? withBytes(v, bytes => latin1(bytes.subarray(0, 4096))) : v;
  return typeof url === "string" && url.startsWith("s3://") ? (remotes.open?.(url, options) ?? null) : null;
}

function storeFor(v: JS, isTarget: boolean): FileStore {
  const place = isPath(v) ? v : files.call("placeOf", v, isTarget);
  if (typeof place === "string" && place.length > 1365 && utf8Length(place) >= 4096) throw systemError(-36, "open", place);
  return typeof place === "string" ? new FileStore(place, -1) : new FileStore("", E.toInt32(place));
}

function carriedBlob(path: string, file: Carried): BlobObject {
  const blob = BlobObject.of(file.bytes.slice());
  blob.type = byExtension(path) ?? "";
  blob.hasCommonType = blob.hasSetType = blob.type !== "";
  blob.name = path.startsWith("/$bunfs/root/") ? path.slice("/$bunfs/root/".length) : path;
  return blob;
}

/** The whole of it, in a program that has been compiled ahead of time */
export const isCarriedFile = (blob: BlobObject): boolean =>
  records.size > 0 && blob.name !== null && blob.offset === 0 && dataAt("/$bunfs/root/" + blob.name)?.bytes.length === blob.size;

export function exposeFileBlobs(into: JSObject): void {
  expose(into, "file", 2, (self, args) => {
    const remote = remoteAt(args.at(0), args.at(1));
    if (remote !== null) return remote;
    const store = storeFor(args.at(0), false);
    const inside = store.isByNumber ? undefined : dataAt(fromEntered(store.path));
    if (inside !== undefined) return carriedBlob(fromEntered(store.path), inside);
    const blob = BlobObject.ofFile(store);
    const options = args.at(1);
    const type = options instanceof JSObject ? option(options, "type") : undefined;
    blob.setLongType(type instanceof E.StringObject ? E.toStr(type) : type || undefined);
    if (options instanceof JSObject) blob.lastModified = E.toNumber(option(options, "lastModified")) || 0;
    return blob;
  });
  expose(into, "write", 1, (self, args) => writeTo(args.at(0), args.at(1), args.at(2)));
}
