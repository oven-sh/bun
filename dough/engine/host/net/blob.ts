"use dough";
import { Descriptor, EMPTY, ifNarrowOnce, Path, utf16, utf8Length } from "dough";
import * as sys from "../../../bun/sys/calls.ts";
import type { Errno } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { boundaryOf, byExtension, isCommon, isRegistered, longForm, OTHER } from "../../../bun/http/mime.ts";
import { Bytes, Queue } from "../../../bun/net/queue.ts";
import { atPath } from "../../../bun/sys/disk.ts";
import { symLength } from "../../../bun/test/matchers-collections.ts";
import { parseDecodedJSON } from "../../builtins/json-quick.ts";
import * as E from "../../index.ts";
import { isTooLong, mostAllocated, outOfMemory, tooLong } from "../limits.ts";
import { Args, JSObject, JSPromise, P, Peek, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { symCloneAs } from "../../web/clone.ts";
import { Printable, Printer } from "../inspect.ts";
import { succeeded } from "../processes.ts";
import { bytesOf, expose } from "../system.ts";
import { copyOf, files, isBinary, Native, newError, newUint8Array, option, promiseOf, refuse, resolved } from "./shared.ts";
import { Remote } from "./remote.ts";
import { rejectedLater, sizeText, systemError, then, utf8, withBytes } from "./shared.ts";
import { emptyStream, streamOf } from "../streams/bodies.ts";
import { Fact, ReadableObject, Supply } from "../streams/readable.ts";
import { blobFromWire, blobToWire } from "./blob-wire.ts";
import { isReady, withNumber } from "./file-sink.ts";
import { formFrom } from "./form.ts";
import { Chunks, readAll, readSoon, writerOf, writeToBlob } from "./file-blobs.ts";
import { eachGlobal, former } from "../renewal.ts";

/** Of a size or a time */
export const UNKNOWN = 4503599627370495;
const NOTHING: Lasting<Uint8Array> = new Uint8Array(0);
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export const enum FileKind {
  Pipe = 0o010000,
  Character = 0o020000,
  Directory = 0o040000,
  Regular = 0o100000,
  Socket = 0o140000,
}

const LARGEST_FILE = 140737488355328;
const status = new BigInt64Array(18);

export class FileFacts implements Value {
  constructor(
    readonly kind: int,
    readonly size: usize,
    readonly modified: number,
  ) {}

  private static after(result: int): FileFacts | null {
    if (result < 0) return null;
    const size = Math.min(Math.max(Number(status[6]), 0), LARGEST_FILE) as usize;
    return new FileFacts(Number(status[3] & 0o170000n) as int, size, Number(status[11]) * 1000 + Math.floor(Number(status[12]) / 1e6));
  }

  static of(fd: Descriptor): FileFacts | null {
    return FileFacts.after(sys.describe(fd, status));
  }

  static at(path: string): FileFacts | null {
    return FileFacts.after(atPath(path, p => sys.describePath(-100, p, status, 0)));
  }
}

/** The scripts in js/ use what other scripts can replace, so what they hand over is looked at. */
export function asBlob(v: JS): BlobObject {
  return v instanceof BlobObject ? v : refuse("Expected a Blob");
}

export function bytesRead(v: JS): Uint8Array {
  return v instanceof E.TypedArray && v.offset === 0 && v.byteLength === v.block.byteLength ? v.block.take() : copyOf(bytesOf(v, "data"));
}

export function openToRead(path: string, more: u32 = 0): Descriptor | Errno {
  const made = Path.of(path);
  return made === null ? -2 : sys.open(-100, made, 0o4000 | more, 0);
}

export class FileStore {
  /** As of the first look that found it */
  facts: FileFacts | null = null;
  private seenByClone: FileFacts | null = null;

  /** It goes by the number unless that is negative, and `path` is empty then. */
  constructor(
    readonly path: string,
    readonly fd: i32,
  ) {
    E.shadowing.hasAsked = true;
  }

  get isByNumber(): boolean {
    return this.fd >= 0;
  }

  open(): Descriptor | Errno {
    return this.isByNumber ? sys.duplicate(this.fd, 1030, 3) : openToRead(this.path);
  }

  forget(): undefined {
    this.facts = null;
  }

  look(): FileFacts | null {
    if (this.facts !== null) return this.facts;
    if (!this.isByNumber) return (this.facts = FileFacts.at(this.path));
    const fd = this.open();
    if (typeof fd === "number") return null;
    this.facts = FileFacts.of(fd);
    fd[Symbol.dispose]();
    return this.facts;
  }

  /** Two that read it would compete for its bytes. */
  get yieldsOnce(): boolean {
    const kind = this.isByNumber || this.facts !== null ? this.look()?.kind : (this.seenByClone ??= FileFacts.at(this.path))?.kind;
    return kind !== undefined && kind !== FileKind.Directory && (this.isByNumber || kind !== FileKind.Regular);
  }

  /** It gives the same each time it is read. */
  get isRepeatable(): boolean {
    return !this.isByNumber && (this.look()?.kind ?? FileKind.Regular) === FileKind.Regular;
  }
}

export const enum As {
  Text,
  JSON,
  ArrayBuffer,
  Bytes,
  Blob,
  FormData,
}

function markLength(bytes: Uint8Array): int {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
}

function textOfBlob(bytes: Uint8Array): string {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xfe ? utf16(bytes.subarray(2)) : textOf(bytes);
}

export function textOf(bytes: Uint8Array, keepsMark: boolean = false): string {
  if (bytes.length > E.MAX_STRING_LENGTH) throw tooLong();
  const text = decoder.decode(bytes.subarray(keepsMark ? 0 : markLength(bytes)));
  if (isTooLong(text.length)) throw tooLong();
  return text;
}

export function jsonOf(text: string): JS {
  return text === "" ? E.throwSyntax("Unexpected end of JSON input") : parseDecodedJSON(text);
}

function jsonOfBlob(bytes: Uint8Array): JS {
  const text = textOfBlob(bytes);
  return bytes.length === 3 && bytes[0] === 0xff ? parseDecodedJSON(text) : jsonOf(text);
}

const encoder = new TextEncoder();
const MOST_WORDS = 1 << 20;

/** Text in ASCII, until somebody needs the bytes */
class Words {
  private made: Bytes | null = null;

  constructor(public text: string | null) {}

  get bytes(): Bytes {
    if (this.made !== null) return this.made;
    const made = (this.made = new Bytes(encoder.encode(this.text!)));
    this.text = null;
    return made;
  }
}

let blobShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(blobShape, (blobShape = it)), () => E.NO_SHAPE);
export const hasBlobs = (): boolean => blobShape !== E.NO_SHAPE;

export class BlobObject extends Printable {
  offset: int = 0;
  size: int;
  /** As it was given */
  type = "";
  hasSetType = false;
  /** Such a type is passed on to slices, and may have a longer form. */
  hasCommonType = false;
  /** It has not been looked up. */
  mayHaveCommonType = false;
  name: string | null = null;
  /** By a script */
  nameGiven: JS | Empty = EMPTY;
  lastModified: number = 0;
  isFile = false;
  /** In a form */
  hidesName = false;
  /** It is made of nothing but text in ASCII. */
  wasText = false;
  facts: u8 = 0;
  /** What `Bun.build` says about it */
  built: JSObject | null = null;
  private stream: ReadableObject | null = null;
  /** The size that it still shows after a body has taken its store */
  lost: int = 0;
  readonly wasRemote: boolean;

  constructor(
    public store: Bytes | Words | FileStore | Remote | null,
    shape: E.Shape = blobShape,
  ) {
    super(store instanceof Remote ? store.shape : shape);
    this.wasRemote = store instanceof Remote;
    this.size = store instanceof Bytes ? store.bytes.length : store instanceof Words ? (store.text?.length ?? 0) : store === null ? 0 : UNKNOWN;
  }

  atHand(what: Peek): JS | Empty {
    return what === Peek.Type ? this.type : what === Peek.Size && this.size !== UNKNOWN ? this.size + this.lost : EMPTY;
  }

  static of(bytes: Own<Uint8Array>): BlobObject {
    return new BlobObject(bytes.length === 0 ? null : new Bytes(bytes));
  }

  static ofFile(file: FileStore): BlobObject {
    const blob = new BlobObject(file);
    blob.type = byExtension(file.path) ?? OTHER;
    blob.hasCommonType = true;
    return blob;
  }

  get file(): FileStore | null {
    return this.store instanceof FileStore ? this.store : null;
  }

  get remote(): Remote | null {
    return this.store instanceof Remote ? this.store : null;
  }

  get isInMemory(): boolean {
    return !(this.store instanceof FileStore || this.store instanceof Remote);
  }

  /** As it is sent */
  get contentType(): string {
    return this.hasCommonType ? longForm(this.type) : this.type;
  }

  get fileName(): string | null {
    const file = this.file;
    return this.name ?? (file !== null && !file.isByNumber ? file.path : (this.remote?.key ?? null));
  }

  /** Nothing if it is not in memory. */
  view(): Lasting<Uint8Array> {
    const store = this.store instanceof Words ? this.store.bytes : this.store;
    return store instanceof Bytes ? store.bytes.subarray(this.offset, this.offset + this.size) : NOTHING;
  }

  private get words(): string | null {
    return this.store instanceof Words ? (this.store.text?.slice(this.offset, this.offset + this.size) ?? null) : null;
  }

  copy(shape: E.Shape = blobShape): BlobObject {
    const made = new BlobObject(this.store, shape);
    made.offset = this.offset;
    made.size = this.size;
    made.type = this.type;
    made.hasSetType = this.hasSetType;
    made.hasCommonType = this.hasCommonType;
    made.mayHaveCommonType = this.mayHaveCommonType;
    made.name = this.name;
    made.lastModified = this.lastModified;
    made.isFile = this.isFile;
    made.wasText = this.wasText;
    made.facts = this.facts;
    made.lost = this.lost;
    return made;
  }

  moved(): BlobObject {
    const made = this.copy();
    if (this.built === null) this.detach();
    return made;
  }

  private detach(): void {
    if (this.size !== UNKNOWN) this.lost += this.size;
    this.store = null;
    this.size = this.offset = 0;
  }

  setType(type: JS): void {
    if (typeof type !== "string") return;
    for (let i = 0; i < type.length; i++) if (type.charCodeAt(i) < 32 || type.charCodeAt(i) > 126) return;
    this.type = lowered(type);
    this.hasSetType = type !== "";
    this.hasCommonType = isCommon(type);
    this.mayHaveCommonType = type === this.type;
  }

  setLongType(type: JS): void {
    this.setType(type);
    this.type = this.contentType;
  }

  /** It stays unknown if the file is not a regular one. */
  resolveSize(): int {
    const file = this.file;
    if (file === null) return this.size;
    const facts = file.look();
    if (facts === null) return (this.size = 0);
    if (facts.kind !== FileKind.Regular && facts.size === 0) return this.size;
    this.offset = Math.min(this.offset, facts.size);
    return (this.size = Math.min(this.size, facts.size - this.offset));
  }

  /** `UNKNOWN` also if the file is not there. */
  knownSize(): int {
    const facts = this.file?.look() ?? null;
    return this.file === null ? this.size : facts?.kind !== FileKind.Regular ? UNKNOWN : this.size === UNKNOWN ? this.resolveSize() : this.size;
  }

  /** Who has given the number goes on where this stops. */
  private readsOn(fd: Descriptor): boolean {
    if (this.file!.isByNumber && this.offset > 0) sys.seek(fd.number, this.offset, 0);
    return this.file!.isByNumber;
  }

  private readRegular(fd: Descriptor, facts: FileFacts): Uint8Array {
    const start = this.offset, readsOn = this.readsOn(fd);
    const all = new Queue();
    all.expect(E.byteCount(Math.min(this.size, Math.max(facts.size - start, 0))));
    const read = (into: Uint8Array, at: usize): int => {
      const part = into.subarray(0, Math.min(this.size - at, 0x7ffff000));
      return succeeded(readsOn ? sys.read(fd, part) : sys.readAt(fd, part, start + at), "read", this.file!.path);
    };
    const extra = new Uint8Array(4096);
    for (let count = 1; count > 0 && all.length < this.size && !all.hasGap; ) {
      const isFull = all.spare === 0;
      count = isFull ? read(extra, all.length) : read(all.room(1), all.length);
      if (isFull) all.add(extra.subarray(0, count));
      else all.wrote(count);
    }
    return all.hasGap ? E.throwRange("Out of memory") : all.take();
  }

  /** However long it takes */
  readNow(): Uint8Array {
    const { file, words } = this;
    if (file === null) return words !== null ? utf8(words) : copyOf(this.view());
    const opened = file.open(), all = new Queue();
    if (typeof opened === "number") throw file.isByNumber ? withNumber(systemError(opened, "fcntl", ""), file.fd) : systemError(opened, "open", file.path);
    using fd = opened;
    const facts = FileFacts.of(fd), isRegular = facts?.kind === FileKind.Regular;
    if (facts !== null && isRegular && facts.size > 0) return this.readRegular(fd, facts);
    if (facts?.kind === FileKind.Pipe) isReady(fd, 1, -1);
    const isPlaced = isRegular && !this.readsOn(fd);
    if (facts?.kind === FileKind.Directory) throw systemError(-21, "read", "");
    while (all.length < this.size) {
      const room = all.room(16384).subarray(0, this.size - all.length);
      const count = isPlaced ? sys.readAt(fd, room, this.offset + all.length) : sys.read(fd, room);
      if (count === 0) break;
      if (count === -11) isReady(fd, 1, -1);
      else all.wrote(succeeded(count, "read", ""));
      if (all.hasGap || all.length > mostAllocated()) throw systemError(-12, "read", file.path);
    }
    return all.take();
  }

  /** A copy of all, or a promise for a `Uint8Array` if that can take long. */
  read(): Uint8Array | JSPromise {
    const file = this.file;
    const words = this.words;
    if (this.store instanceof Remote) return this.store.read(this);
    if (file === null) return words !== null ? utf8(words) : copyOf(this.view());
    const opened = file.open();
    if (typeof opened === "number") return NOTHING.slice(succeeded(opened, file.isByNumber ? "fstat" : "open", file.path));
    const facts = FileFacts.of(opened);
    using fd = opened;
    if (facts?.kind === FileKind.Regular) return this.readRegular(fd, facts);
    if (facts?.kind === FileKind.Directory) return rejectedLater(() => files.call("isDirectory", file.path));
    return readAll(this, fd.number, facts?.kind === FileKind.Pipe && !file.isByNumber && file.facts?.kind !== FileKind.Regular);
  }

  /** It has been made for a body, which had bytes or a string. */
  isOfBody = false;

  private convert(bytes: Uint8Array, as: As): JS {
    if (as === As.Text) return textOfBlob(bytes);
    if (as === As.JSON && isTooLong(bytes.length)) throw tooLong("parse a JSON");
    if (as === As.JSON) return this.isOfBody && bytes.length > 0 ? parseDecodedJSON(textOf(bytes)) : jsonOfBlob(bytes);
    const boundary = boundaryOf(this.contentType);
    if (boundary === null && (bytes.length > 0 || this.file !== null)) throw newError("Invalid encoding");
    return formFrom(bytes, bytes.length === 0 ? "" : (boundary ?? ""));
  }

  /** If it is ASCII, it takes the place of the bytes. */
  private text(): string {
    const text = this.isOfBody ? textOf(this.view()) : textOfBlob(this.view());
    const isAll = this.store instanceof Bytes && this.store.bytes.length === text.length && text.length === this.size && text.length <= MOST_WORDS;
    if (isAll && ifNarrowOnce(text, () => true, () => false)) this.store = new Words(text);
    return text;
  }

  private keep(bytes: Own<Uint8Array>, as: As): JS {
    if (as === As.Bytes && bytes.length > mostAllocated()) throw outOfMemory();
    return as === As.Bytes ? newUint8Array(bytes) : as === As.ArrayBuffer ? E.newBuffer(E.blockOf(bytes)) : this.convert(bytes, as);
  }

  /** The value, or a promise for it */
  to(as: As, isUrgent: boolean = false): JS {
    const words = as <= As.JSON ? this.words : null;
    if (words !== null) return as === As.Text ? words : jsonOf(words);
    if (this.isInMemory && as === As.Text) return this.text();
    if (this.isInMemory && as !== As.Bytes && as !== As.ArrayBuffer) return this.convert(this.view(), as);
    const path = this.file?.path ?? "";
    const all = path === "" || isUrgent ? this.read() : readSoon(this, path, as <= As.JSON);
    if (!(all instanceof JSPromise)) return this.keep(all, as);
    return then(all, read => {
      if (typeof read !== "string") return this.keep(bytesRead(read), as);
      if (isTooLong(read.length)) throw as === As.Text ? tooLong() : tooLong("parse a JSON");
      return as === As.Text ? read : jsonOf(read);
    });
  }

  /** Of a regular file. The bytes do not stay behind in memory. */
  secretText(): string {
    const all = this.read();
    if (all instanceof JSPromise) return "";
    const text = textOfBlob(all);
    all.fill(0);
    return text;
  }

  toStream(chunkSize: JS = undefined, settlesSize: boolean = true): ReadableObject {
    if (this.stream !== null) return this.stream;
    if (chunkSize != null && typeof chunkSize !== "number") refuse("chunkSize must be a number");
    const file = this.file;
    if (this.store instanceof Remote) return this.store.stream(this);
    const wasUnknown = this.size === UNKNOWN;
    if (settlesSize) this.resolveSize();
    if (file === null && this.size === 0) return emptyStream();
    const size = wasUnknown && this.size === 0 ? UNKNOWN : this.size;
    const copy = this.copy();
    copy.isOfBody = this.isOfBody;
    copy.wasText = false;
    if (file === null) copy.name = null;
    const stream = streamOf(file === null ? new Parts(copy, chunkSize ?? MOST_IN_CHUNK) : new Chunks(copy, file, size));
    stream.facts = this.facts | Fact.Native;
    if (file?.isByNumber === true) this.stream = stream;
    return stream;
  }

  slice(args: Args): BlobObject {
    const size = this.size + this.lost;
    if (size === 0) return new BlobObject(null);
    const relative = (v: JS, otherwise: int): int => {
      if (typeof v !== "number") return otherwise;
      const n = v === v ? Math.trunc(v) : -Infinity;
      return 0 + ((n < 0 ? Math.max(n + size, 0) : Math.min(n, size)) as int);
    };
    const start = relative(args.at(0), 0), given = args.at(isWords(args.at(0)) ? 0 : isWords(args.at(1)) ? 1 : 2);
    const type = isWords(given) ? E.toStr(given) : "";
    this.hasCommonType ||= this.mayHaveCommonType && isRegistered(this.type);
    this.mayHaveCommonType = false;
    const made = this.copy();
    made.offset = Math.min(this.offset + start, UNKNOWN);
    made.size = Math.max(relative(isWords(args.at(0)) ? undefined : args.at(1), size) - start, 0);
    made.lost = 0;
    if (this.store === null) made.detach();
    if (!this.hasCommonType) made.type = "";
    if (type !== "") made.setType(type);
    return made;
  }

  print(to: Printer): void {
    const built = this.built;
    if (built === null) return this.printPlainly(to);
    const [kind, map] = [E.toStr(built.getProp("kind")), built.getProp("sourcemap")];
    to.pretty("<r>BuildArtifact (<blue>" + kind + "<r>) {");
    to.indented(() => {
      for (const name of ["path", "loader", "kind", "hash"] as Atom[]) {
        const text = E.toStr(built.getProp(name));
        if (name === "hash" && text === "00000000") continue;
        to.newLine();
        printQuoted(to, "<r>" + name + "<r>: ", text, "");
        to.comma();
      }
      to.newLine();
      to.resetLine();
      this.printPlainly(to);
      if (kind === "sourcemap") return;
      to.comma();
      to.line("<r>sourcemap<r>: ");
      if (map instanceof BlobObject) map.print(to);
      else to.pretty("<yellow>null<r>");
    });
    to.line("}");
    to.resetLine();
  }

  private printPlainly(to: Printer): void {
    const file = this.file;
    if (this.store instanceof Remote) return this.store.print(to, this);
    if (this.lost > 0) return to.pretty("<d>[<r>" + (this.isFile ? "File" : "Blob") + "<r> detached<d>]<r>");
    if (file === null) to.pretty("<r>" + (this.isFile ? "File" : "Blob") + "<r> (<yellow>" + sizeText(this.size) + "<r>)");
    else if (file.isByNumber) to.pretty("<r>FileRef<r> (<r>fd<d>:<r> <yellow>" + file.fd + "<r>)<r>");
    else printQuoted(to, "<r>FileRef<r> (", file.path, ")<r>");
    const hasName = this.isFile ? this.fileName !== null : file === null && this.store !== null && (this.name ?? "") !== "";
    let left = Number(hasName) + Number(this.type !== "") + Number(this.offset > 0) + Number(this.lastModified !== 0);
    if (left === 0) return;
    const end = (): void => {
      if (--left > 0) to.comma();
    };
    to.out.add(" {");
    to.indented(() => {
      if (hasName) to.newLine();
      if (hasName) printQuoted(to, "name<d>:<r> ", this.fileName ?? "", "");
      if (hasName) end();
      if (this.type !== "") to.newLine();
      if (this.type !== "") printQuoted(to, "type<d>:<r> ", this.type, "");
      if (this.type !== "") end();
      if (this.offset > 0) to.line("offset<d>:<r> <yellow>" + this.offset + "<r>\n");
      if (this.offset > 0) end();
      if (this.lastModified !== 0) to.line("lastModified<d>:<r> <yellow>" + E.toStr(this.lastModified) + "<r>");
    });
    to.line("}");
  }
}

function printQuoted(to: Printer, before: string, text: string, after: string): void {
  to.pretty(before);
  to.tinted("\x1b[32m", '"' + text + '"');
  to.pretty(after);
}

function gather(parts: JSObject): BlobObject {
  const all = new Queue();
  let isText = true, expected = 0;
  const list = E.listFrom(parts);
  for (const it of list) expected += it instanceof BlobObject ? it.view().length : typeof it === "string" ? utf8Length(it) : isBinary(it) ? bytesOf(it, "part").length : 0;
  all.expect(expected);
  for (const given of list) {
    const part = (given == null && list.length > 1) || given instanceof BlobObject || isBinary(given) ? given : E.toStr(given);
    const before = all.length;
    if (part instanceof BlobObject) all.add(part.view());
    else if (part != null) withBytes(part, bytes => all.add(bytes));
    isText &&= typeof part === "string" ? all.length - before === part.length : part instanceof BlobObject ? part.wasText : part == null;
  }
  const blob = all.hasGap ? E.throwRange("Out of memory") : BlobObject.of(all.take());
  blob.wasText = isText;
  return blob;
}

const MOST_IN_CHUNK = 2097152;

export class Parts extends Supply {
  private at: int = 0;
  private readonly most: int;

  constructor(
    private readonly blob: BlobObject,
    chunkSize: number,
  ) {
    super(blob);
    this.most = Math.min(Math.max(Math.trunc(chunkSize) || 0, 262144), MOST_IN_CHUNK) as int;
  }

  next(): JS {
    const start = this.at;
    this.at = Math.min(this.blob.size, start + (start === 0 ? 16384 : start === 16384 ? this.most : Math.min(2 * this.most, MOST_IN_CHUNK)));
    return start < this.at ? newUint8Array(copyOf(this.blob.view().subarray(start, this.at))) : null;
  }

  fill(room: Uint8Array): int {
    const part = this.blob.view().subarray(this.at, this.at + room.length);
    room.set(part);
    this.at += part.length;
    return part.length;
  }

  isOver(): boolean {
    return this.at === this.blob.size;
  }
}

export function blobFrom(v: JS, wantsArray: boolean, moves: boolean = false): BlobObject {
  if (v == null) return new BlobObject(null);
  if (isBinary(v)) return BlobObject.of(copyOf(bytesOf(v, "data")));
  if (v instanceof E.JSArray) {
    const only = v.length === 1 ? E.getIndex(v, 0) : undefined;
    if (only instanceof BlobObject) return moves ? only.moved() : only.copy();
    if (isBinary(only)) return BlobObject.of(copyOf(bytesOf(only, "data")));
    if (only == null && v.length === 1) return BlobObject.of(utf8(E.toStr(only)));
    if (typeof only !== "string" || only === "" || only.length > MOST_WORDS || utf8Length(only) !== only.length) return gather(v);
    const blob = new BlobObject(new Words(only));
    blob.wasText = true;
    return blob;
  }
  if (wantsArray) refuse("new Blob() expects an Array");
  if (v instanceof BlobObject) return moves ? v.moved() : v.copy();
  const text = E.toStr(v), blob = BlobObject.of(utf8(text));
  blob.wasText = blob.size === text.length;
  return blob;
}

function newBlob(args: Args, shape: E.Shape): BlobObject {
  const blob = blobFrom(args.at(0), true).copy(shape);
  const options = args.at(1);
  if (options instanceof JSObject) blob.setType(option(options, "type"));
  return blob;
}

function newFile(args: Args, shape: E.Shape): BlobObject {
  if (args.length < 2) refuse("new File(bits, name) expects at least 2 arguments");
  const name = E.toStr(args.at(1));
  const blob = blobFrom(args.at(0), true).copy(shape);
  const options = args.at(2);
  blob.name = name;
  blob.isFile = true;
  if (options instanceof JSObject) blob.setType(option(options, "type"));
  const time = options instanceof JSObject ? option(options, "lastModified") : undefined;
  blob.lastModified = time === undefined ? Date.now() : E.toNumber(time) || 0;
  return blob;
}

function sizeOf(blob: BlobObject): number {
  if (blob.size === UNKNOWN && blob.remote !== null) return NaN;
  const size = blob.size === UNKNOWN ? blob.resolveSize() : blob.size;
  return size === UNKNOWN ? Infinity : size + blob.lost;
}

function exists(blob: BlobObject): boolean {
  const file = blob.file;
  if (blob.size === UNKNOWN) blob.resolveSize();
  return file === null || file.look()?.kind === FileKind.Regular || file.look()?.kind === FileKind.Pipe;
}

const isWords = (v: JS): boolean => typeof v === "string" || v instanceof E.StringObject;
const blobOrNull = (v: JS): BlobObject | null => (v instanceof BlobObject ? v : null);

function placeOf(blob: JS): JS {
  const file = blobOrNull(blob)?.file ?? null;
  return file === null ? undefined : file.isByNumber ? file.fd : file.path;
}

function members(imageOf: JS): Native<BlobObject> {
  const c = new Native<BlobObject>("Blob", blobOrNull);
  const conversion = (name: Atom, as: As): void => c.method(name, 0, b => promiseOf(() => b.to(as)));
  const unlink = (b: BlobObject, args: Args): JS => b.remote?.unlink(args.at(0)) ?? files.call("unlink", b);
  conversion("arrayBuffer", As.ArrayBuffer);
  conversion("bytes", As.Bytes);
  c.method("delete", 0, unlink);
  c.method("exists", 0, b => b.remote?.exists() ?? resolved(exists(b)));
  conversion("formData", As.FormData);
  c.method("image", 0, (b, args) => E.call2(imageOf, undefined, b, args.at(0)));
  conversion("json", As.JSON);
  c.getter("lastModified", b => b.file?.look()?.modified ?? (b.isFile && b.file === null ? b.lastModified : UNKNOWN));
  c.field(
    "name",
    b => (b.nameGiven !== EMPTY ? b.nameGiven : (b.fileName ?? undefined)),
    (b, name) => {
      if (name != null && !isWords(name)) return;
      b.name = name == null ? null : E.toStr(name);
      b.nameGiven = name;
    },
  );
  c.getter("size", sizeOf, P.Enumerable, Peek.Size);
  c.method("slice", 2, (b, args) => b.slice(args));
  c.method("stat", 0, b => b.remote?.stat() ?? files.call("stat", b));
  c.method("stream", 1, (b, args) => b.toStream(args.at(0), false));
  conversion("text", As.Text);
  c.getter("type", b => b.type, P.Enumerable, Peek.Type);
  c.method("unlink", 0, unlink);
  c.method("write", 2, writeToBlob);
  c.method("writer", 1, (b, args) => writerOf(b, args.at(0)));
  return c;
}

class FileConstructor extends E.Discerning {
  hasInstance(v: JS): boolean {
    return v instanceof BlobObject && v.isFile;
  }
}

/** It has no prototype of its own. */
function defineFile(proto: JSObject): JSObject {
  let File: JSObject | null = null;
  File = new FileConstructor(realm.functionShape, "File", 2, (self, args, newTarget) => {
    if (newTarget === undefined) E.throwType("Class constructor File cannot be invoked without 'new'");
    return newFile(args, newTarget === File ? blobShape : E.shapeFor(newTarget, () => blobShape));
  });
  File.flags |= E.O.Constructor;
  File.defineOrThrow("prototype", E.dataDesc(proto, 0));
  File.renewShape();
  return File;
}

export function defineBlobs(into: JSObject): void {
  const c = members(into.getProp("imageOf"));
  into.append("Blob", c.finish(0, newBlob), P.All);
  blobShape = E.rootShape(c.proto);
  E.method(c.proto, symCloneAs, 0, self => {
    const made = self instanceof BlobObject ? self.copy() : undefined;
    if (self instanceof BlobObject) self.resolveSize();
    return made;
  });
  E.method(c.proto, symLength, 0, self => (self instanceof BlobObject && self.knownSize() !== UNKNOWN ? self.size : Infinity));
  into.append("File", defineFile(c.proto), P.All);
  expose(into, "isBlob", 1, (self, args) => args.at(0) instanceof BlobObject);
  expose(into, "describeBuilt", 2, (self, args) => void (asBlob(args.at(0)).built = E.toObject(args.at(1))));
  expose(into, "copyOfBlob", 1, (self, args) => asBlob(args.at(0)).copy());
  /** The path, or the number of the descriptor. Undefined if it is in memory. */
  expose(into, "placeOf", 1, (self, args) => placeOf(args.at(0)));
  expose(into, "isElsewhere", 1, (self, args) => blobOrNull(args.at(0))?.isInMemory === false);
  expose(into, "blobToWire", 1, (self, args) => blobToWire(asBlob(args.at(0))));
  expose(into, "isDetachedBlob", 1, (self, args) => blobOrNull(args.at(0))?.store === null);
  expose(into, "blobFromWire", 2, (self, args) => {
    const at = E.toInt32(args.at(1));
    return blobFromWire(bytesOf(args.at(0), "bytes"), at);
  });
  expose(into, "contents", 1, (self, args) => asBlob(args.at(0)).to(As.Bytes, true));
}
