// Headers, Blob, File, FormData, Request and Response, as far as they are in memory
import { CONTENT_TYPE, Field, Fields, FieldValue, LOCATION, Name, SET_COOKIE, valueOf } from "../../bun/http/fields.ts";
import { AbortController, AbortSignal, DOMException } from "./abort.ts";
import { Buffer, TextDecoder } from "./bytes.ts";
import { $CodedTypeError, $mustBe } from "./coded.ts";
import { $offThread } from "./timers.ts";
import { $Uint8Array, ArrayBuffer } from "./typed.ts";
import { URL, URLSearchParams } from "./url.ts";
import { $someBytes } from "./webcrypto.ts";

type Bytes = Lasting<Uint8Array>;
export type HeadersInit = unknown;
export type BodyInit = unknown;
export type BlobPart = unknown;
export type RequestInfo = Request | string;
export type FormDataEntryValue = File | string;

function option(options, name) {
  return options != null && name in options ? options[name] : undefined;
}

function nameOf(text: string): Name {
  const name = Name.of(text);
  if (name === null) throw new TypeError("Invalid header name: '" + text + "'");
  return name;
}

function fieldValue(name: string, text: string): FieldValue {
  const value = FieldValue.of(text);
  if (value === null) throw new TypeError("Header '" + (Name.of(name)?.spelled ?? name) + "' has invalid value");
  return value;
}

/** What has come over the wire */
export class $Parsed {
  constructor(readonly $fields: Fields) {}

  private $hasMore(): void {}
}

function mustBeHeaders<T>(given: T, name: string): void {
  $asMade(given, it => void ($kindOf(it) === $Kind.Primitive && it !== undefined && $mustBe(name, "an instance of Headers, Array, or Object", it)));
}

function headersIn(init) {
  const given = option(init, "headers");
  mustBeHeaders(given, "headers");
  return given;
}

function fieldsFrom<T>(init: T): Fields {
  return $asMade(init, (it): Fields => {
    if (it instanceof $Parsed) return it.$fields;
    if (it instanceof Headers) return it.$fields.clone();
    const fields = new Fields(), add = (name: string, value: string): void => fields.append(nameOf(name), fieldValue(name, value));
    mustBeHeaders(it, "init");
    if (!$isIterable(it)) return $eachProperty(it, (name, value) => add(name, $textOf(value))), fields;
    for (const pair of it) {
      const both: string[] = [];
      $asMade(pair, parts => {
        if ($kindOf(parts) === $Kind.Primitive) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "Value is not a sequence");
        if (!$isIterable(parts)) throw new TypeError("Type error");
        for (const part of parts) both.push($textOf(part));
      });
      if (both.length !== 2) throw new TypeError("Header sub-sequence must contain exactly two items");
      add(both[0], both[1]);
    }
    return fields;
  });
}

export class Headers {
  readonly $fields: Fields;

  constructor(init?) {
    this.$fields = fieldsFrom(init);
  }

  get count(): int {
    return this.$fields.count;
  }

  append<V>(name: string, value: V): void {
    this.$fields.append(nameOf(name), fieldValue(name, $textOf(value)));
  }

  set<V>(name: string, value: V): void {
    this.$fields.set(nameOf(name), fieldValue(name, $textOf(value)));
  }

  delete(name: string): void {
    this.$fields.delete(nameOf(name));
  }

  get(name: string): string | null {
    return this.$fields.get(nameOf(name));
  }

  has(name: string): boolean {
    return this.$fields.has(nameOf(name));
  }

  getSetCookie(): string[] {
    return this.$fields.setCookies();
  }

  getAll(name: string): string[] {
    if (asciiLower(name) !== "set-cookie") throw new TypeError('Only "set-cookie" is supported.');
    return this.$fields.setCookies();
  }

  /** It sees what is changed while it is under way. */
  *entries(): Generator<$Placed<[string, string]>> {
    let sorted: Field[] = [], version = -1;
    for (let at = 0; ; at++) {
      if (version !== this.$fields.version) sorted = this.$fields.sorted();
      version = this.$fields.version;
      if (at >= sorted.length) return;
      yield [sorted[at].name.lower, sorted[at].value.text];
    }
  }

  *keys(): Generator<string> {
    for (const pair of this.entries()) yield pair[0];
  }

  *values(): Generator<string> {
    for (const pair of this.entries()) yield pair[1];
  }

  $iter(): Generator<$Placed<[string, string]>> {
    return this.entries();
  }

  [Symbol.iterator](): Generator<$Placed<[string, string]>> {
    return this.entries();
  }

  forEach(visit: (value: string, name: string, all: Headers) => void): void {
    for (const pair of this.entries()) visit(pair[1], pair[0], this);
  }

  toJSON(): $Shared<$Record<string | Gc<string[]>>> {
    const made: $Shared<$Record<string | Gc<string[]>>> = new $Record<string | Gc<string[]>>();
    for (const f of this.$fields.those(true)) made.$set(f.name.lower, f.value.text);
    if (this.$fields.has(SET_COOKIE)) made.$set("set-cookie", this.$fields.setCookies());
    for (const f of this.$fields.those(false)) made.$set(f.name.lower, f.value.text);
    return made;
  }

  $show(p): void {
    const before = p.quotesKeys;
    p.quotesKeys = true;
    p.tint("\x1b[0m");
    p.shownAs(this.toJSON(), "Headers", "Headers ");
    p.quotesKeys = before;
  }

  $inspected(p, level: int): string {
    return "Headers {}";
  }

  get [Symbol.toStringTag](): string {
    return "Headers";
  }

  private $hasMore(): void {}
}

function sizeText(size: number): string {
  if (size < 512) return size === 0 ? "0 KB" : size + " bytes";
  const magnitude = Math.floor(Math.floor(Math.log2(size)) / 9) | 0, value = size / 1000 ** magnitude;
  return value.toFixed(value - Math.trunc(value) <= 0.1 ? 1 : 2) + " " + " KMGTPEZY"[magnitude] + "B";
}

function bytesOf<T>(part: T): Bytes {
  return $asMade(part, (it): Bytes => {
    if (it instanceof Blob) return it.$contents();
    if (it instanceof ArrayBuffer) return it.$bytes.slice();
    if ($hasMember(it, "getFloat64")) return it.$all().slice();
    if ($kindOf(it) !== $Kind.Typed) return new TextEncoder().encode($textOf(it));
    return "$items" in it ? it.$all().slice() : it.slice();
  });
}

function joined<T>(parts: T): Bytes {
  const all: Bytes[] = [], held: Bytes[] = [];
  $asMade(parts, it => {
    if (it != null && $kindOf(it) !== $Kind.List) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", "new Blob() expects an Array");
    if (it === undefined) return;
    for (const part of it) {
      if (part == null) continue;
      all.push(bytesOf(part));
      if (!$mentions("node:bun/files") || !$asMade(part, (each): boolean => each instanceof Blob && each.$isFile())) held.push(all.at(-1)!);
    }
  });
  return all.length === 1 ? all[0] : Buffer.concat(held).$items;
}

function typeFrom(given: string): string {
  for (let i = 0; i < given.length; i++) if (given.charCodeAt(i) < 32 || given.charCodeAt(i) > 126) return "";
  return asciiLower(given)!;
}

const UTF8 = ";charset=utf-8";

/** What a body that is a blob says of itself */
function typeToSend(given: string): string {
  if (["application/javascript", "text/javascript", "text/jsx"].includes(given)) return "text/javascript" + UTF8;
  if (["application/json", "text/css", "text/html", "text/plain"].includes(given)) return given + UTF8;
  return given === "application/webassembly" ? "application/wasm" : given === "application/x-www-form-urlencoded" ? given + ";charset=UTF-8" : typeFrom(given);
}

function typeReceived(given: string): string {
  const slash = given.indexOf("/"), kind = given.slice(0, Math.max(slash, 0)), rest = given.slice(slash + 1).split(";")[0];
  check(typeFrom(given) !== "");
  if (slash < 0) return given;
  if (kind === "" || kind.startsWith("*") || slash + 1 === given.length) return "application/octet-stream";
  if (kind === "application" && (rest === "json" || rest === "geo+json")) return "application/json" + UTF8;
  if (kind.length === 11 && (rest === "octet-stream" || rest === "wasm")) return "application/" + rest;
  return kind === "text" && ["css", "html", "javascript", "plain"].includes(rest) ? "text/" + rest + UTF8 : given;
}

async function madeOf<T>(all: Promise<Buffer>, make: Own<(bytes: Bytes) => T>): Promise<$Shared<T>> {
  return make((await all).$items);
}

function partIn(part: unknown): Buffer | undefined {
  return part === undefined ? undefined : Buffer.$of(bytesOf(part));
}

function settled<T>(make: () => T): Promise<$Shared<T>> {
  const p = new Promise<$Shared<T>>();
  p.$settleBy(make);
  return p;
}

function parsed<T>(bytes: Uint8Array): $Shared<T> {
  if (bytes.length === 0) throw new SyntaxError("Unexpected end of JSON input");
  return JSON.parse<$Shared<T>>(new TextDecoder().decode(bytes));
}

let streams: unknown;

/** plain/body-streams.ts has what takes streams. */
export function $$servesBodies(how: unknown): void {
  streams = how;
}

function ofStreams(name: string, x: unknown): unknown {
  check($mentions("%$$servesBodies"));
  return $call1($readName(streams, name), undefined, x);
}

/** A stream that is a body */
export abstract class $Streamed {
  abstract isUsed(): boolean;
  abstract read(): $Source;
  abstract all(): Promise<Buffer>;
  /** It keeps the other branch. */
  abstract split(): $Streamed;
}

class Plain extends $Streamed {
  constructor(public stream: unknown) {
    super();
  }

  isUsed(): boolean {
    return ofStreams("isUsed", this.stream) === true;
  }

  read(): $Source {
    return ofStreams("read", this.stream) as $Source;
  }

  async all(): Promise<Buffer> {
    return (await ofStreams("all", this.stream)) as Buffer;
  }

  split(): $Streamed {
    const both = ofStreams("twice", this.stream);
    this.stream = $readName(both, "a");
    return new Plain($readName(both, "b"));
  }
}

function faceOf(it: $Streamed) {
  if ($isOpened()) return (it as Plain).stream;
  if (!$mentions("node:stream/web")) $leaveClosed("Nothing has told that this takes streams");
  return (it as $Flowing).stream;
}

function flowOf(bytes: Uint8Array, isSpent: boolean): $Streamed {
  if ($isOpened()) return new Plain(ofStreams(isSpent ? "spent" : "of", $Uint8Array.$of(bytes.slice())));
  if (!$mentions("node:stream/web")) $leaveClosed("Nothing has told that this takes streams");
  return $flowOf(bytes, isSpent);
}

function flowOfFile(file: Blob): $Streamed {
  return $isOpened() ? new Plain(ofStreams("ofFile", file)) : $flowOfFile(file);
}

function flowOver(source: $Source): $Streamed {
  return $isOpened() ? new Plain(ofStreams("over", source)) : $flowOver(source);
}

function plainly(stream: unknown): $Streamed | null {
  return stream === undefined ? null : new Plain(stream);
}

export function $$drawn(draw: unknown, drop: unknown): $Source {
  return new $Drawn(async () => partIn(await $call0(draw, undefined)), reason => void $call1(drop, undefined, reason));
}

function sized(p, name: string, size: number): string {
  return p.around("<r>" + name + "<r> (<yellow>", sizeText(size), "<r>)");
}

function stated(p, name: string, value: boolean | number): string {
  return p.around("<r>" + name + "<d>:<r> <r><yellow>", "" + value, "<r>");
}

export class Blob {
  private readonly $bytes: Bytes;
  private $type: string;
  private $sentAs: string;

  constructor(parts?, options?) {
    check(option(options, "endings") !== "native");
    this.$bytes = joined(parts);
    const given = option(options, "type"), type = typeof given === "string" ? given : "";
    this.$type = typeFrom(type);
    this.$sentAs = typeToSend(type);
  }

  $contents(): Bytes {
    return this.$bytes;
  }

  private made<T>(make: Own<(bytes: Bytes) => T>): Promise<$Shared<T>> {
    if ($mentions("node:bun/files") && this.$isFile()) return $offThread(() => make(this.$contents()));
    return settled(() => make(this.$bytes));
  }

  $isFile(): boolean {
    return false;
  }

  get type(): string {
    return this.$type;
  }

  $typeToSend(): string {
    return this.$isFile() ? this.type : this.$sentAs;
  }

  $beOfType(type: string, sentAs: string): void {
    this.$type = type;
    this.$sentAs = sentAs;
  }

  get size(): number {
    return this.$bytes.length;
  }

  slice(from: int = 0, to?: int, type: string = ""): Blob {
    return new Blob([this.$bytes.subarray(from, to ?? this.$bytes.length)], { type });
  }

  formData(): Promise<FormData> {
    if (!$mentions("formData")) return $$unreached(this);
    return this.made(bytes => {
      const boundary = $boundaryOf(this.$typeToSend());
      if (boundary === null && (bytes.length > 0 || this.$isFile())) throw new Error("Invalid encoding");
      return $formFrom(bytes, bytes.length === 0 ? "" : boundary!);
    });
  }

  text(): Promise<string> {
    return this.made(bytes => new TextDecoder().decode(bytes));
  }

  json<T = unknown>(): Promise<$Shared<T>> {
    return this.made(bytes => parsed<T>(bytes));
  }

  bytes(): Promise<$Uint8Array> {
    return this.made(bytes => $Uint8Array.$of(bytes.slice()));
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return this.made(bytes => $Uint8Array.$of(bytes.slice()).buffer);
  }

  $cloned(): Blob {
    return this instanceof File ? this.$like(this, this.type) : new Blob([this], { type: this.type });
  }

  stream() {
    return faceOf($mentions("node:bun/files") && this.$isFile() ? flowOfFile(this) : flowOf(this.$bytes, false));
  }

  $about(p): string[] {
    return this.type === "" ? [] : [p.around('type<d>:<r> <green>"', this.type, '"<r>')];
  }

  $show(p): void {
    const all = this.$about(p);
    p.lines(sized(p, this instanceof File ? "File" : "Blob", this.size), all.length, i => p.out.add(p.around("", all[i], i + 1 < all.length ? "<r><d>,<r>" : "")));
  }

  $inspected(p, level: int): string {
    return this[Symbol.toStringTag] + " {}";
  }

  $forJson(): $Shared<$Record<unknown>> {
    return new $Record<unknown>();
  }

  get [Symbol.toStringTag](): string {
    return "Blob";
  }

  private $hasMore(): void {}
}

export class File extends Blob {
  readonly lastModified: number;
  private isPart = false;
  private $title: string | undefined;

  constructor(parts, name: string, options?) {
    super(parts, options);
    this.$title = name;
    const time = option(options, "lastModified");
    check(time !== null);
    this.lastModified = (time ?? Date.now()) || 0;
  }

  get name(): string | undefined {
    return this.$title;
  }

  get $fileName(): string {
    return this.$title ?? "";
  }

  $withoutName(): this {
    this.$title = undefined;
    return this;
  }

  $like(content: Blob, type: string): File {
    const made = new File([content], "", { type, lastModified: this.lastModified });
    made.$title = this.$title;
    return made;
  }

  $isNotShown(): this {
    this.isPart = true;
    return this;
  }

  slice(from: int = 0, to?: int, type: string = ""): Blob {
    return this.$like(super.slice(from, to), type).$isNotShown();
  }

  $about(p): string[] {
    check(!this.isPart);
    return [...(this.$title === undefined ? [] : [p.around('name<d>:<r> <green>"', this.$title, '"<r>')]), ...super.$about(p), ...(this.lastModified === 0 ? [] : [p.around("lastModified<d>:<r> <yellow>", "" + this.lastModified, "<r>")])];
  }
}

function entryOf<V>(value: V, name: string | undefined): File | string {
  return $asMade(value, (it): File | string => {
    if (!(it instanceof Blob) && name !== undefined) throw new TypeError("Expected argument to be a Blob.");
    if (!(it instanceof Blob)) return $textOf(it).toWellFormed();
    if (it instanceof File && name === undefined) return it;
    const isOnDisk = $hasMember(it, "$path"), title = name ?? (isOnDisk ? it.name : undefined);
    const made = new File([it], title ?? "", { type: it.type, lastModified: it instanceof File || isOnDisk ? it.lastModified : 0 });
    made.$beOfType(made.type, it.$typeToSend());
    if (isOnDisk) made.$isNotShown();
    return title === undefined ? made.$withoutName() : made;
  });
}

function inLines(text: string): string {
  return text.$$replaceAll("\r\n", "\n").$$replaceAll("\r", "\n").$$replaceAll("\n", "\r\n");
}

function escaped(name: string): string {
  return name.$$replaceAll('"', "%22").$$replaceAll("\r", "%0D").$$replaceAll("\n", "%0A");
}

export class FormData {
  private names: string[] = [];
  private all: (File | string)[] = [];

  append<V>(name: string, value: V, fileName?: string): void {
    const entry = entryOf(value, fileName);
    this.all.push(entry);
    this.names.push(name.toWellFormed());
  }

  private drop(name: string, from: int): void {
    const names = this.names.slice();
    this.all = this.all.filter((_, i) => i < from || names[i] !== name);
    this.names = names.filter((it, i) => i < from || it !== name);
  }

  set<V>(name: string, value: V, fileName?: string): void {
    if (!this.names.includes(name)) return this.append(name, value, fileName);
    const entry = entryOf(value, fileName), at = this.names.indexOf(name);
    this.all[at] = entry;
    this.drop(name, at + 1);
  }

  delete(name: string): void {
    this.drop(name, 0);
  }

  get(name: string): File | string | null {
    const at = this.names.indexOf(name);
    return at < 0 ? null : this.all[at];
  }

  getAll(name: string): (File | string)[] {
    return this.all.filter((_, i) => this.names[i] === name);
  }

  has(name: string): boolean {
    return this.names.includes(name);
  }

  *entries(): Generator<$Placed<[string, File | string]>> {
    for (let i = 0; i < this.all.length; i++) yield [this.names[i], this.all[i]];
  }

  *keys(): Generator<string> {
    for (let i = 0; i < this.all.length; i++) yield this.names[i];
  }

  *values(): Generator<File | string> {
    for (let i = 0; i < this.all.length; i++) yield this.all[i];
  }

  $iter(): Generator<$Placed<[string, File | string]>> {
    return this.entries();
  }

  [Symbol.iterator](): Generator<$Placed<[string, File | string]>> {
    return this.entries();
  }

  forEach(visit: (value: File | string, name: string, all: FormData) => void): void {
    for (let i = 0; i < this.all.length; i++) visit(this.all[i], this.names[i], this);
  }

  $inParts(boundary: string): Bytes {
    const parts: (File | string)[] = [];
    for (let i = 0; i < this.all.length; i++) {
      const value = this.all[i];
      parts.push("--" + boundary + '\r\nContent-Disposition: form-data; name="' + escaped(inLines(this.names[i])) + '"');
      if (typeof value !== "string") parts.push('; filename="' + escaped(value.$fileName) + '"\r\nContent-Type: ' + (value.$typeToSend() || "application/octet-stream"));
      parts.push("\r\n\r\n", typeof value === "string" ? inLines(value) : value, "\r\n");
    }
    parts.push("--" + boundary + "--\r\n");
    return joined(parts);
  }

  /** What a program gets has a tag. */
  toJSON(key?: string): $Shared<$Record<File | string | Gc<(File | string)[]>>> {
    check(key !== undefined);
    return this.asRecord();
  }

  private asRecord(): $Shared<$Record<File | string | Gc<(File | string)[]>>> {
    const made: $Shared<$Record<File | string | Gc<(File | string)[]>>> = new $Record<File | string | Gc<(File | string)[]>>();
    for (const name of new Set(this.names)) {
      const all = this.getAll(name);
      if (all.length === 1) made.$set(name, all[0]);
      else made.$set(name, all);
    }
    return made;
  }

  $show(p): void {
    const before = p.quotesKeys;
    p.quotesKeys = true;
    if (this.all.length === 0) p.object(this.asRecord(), "");
    else p.shownAs(this.asRecord(), "FormData");
    p.quotesKeys = before;
  }

  get [Symbol.toStringTag](): string {
    return "FormData";
  }

  private $hasMore(): void {}
}

/** A body that comes bit by bit */
export abstract class $Source {
  private all: Promise<Buffer> | null = null;
  isShared = false;

  private $hasMore(): void {}

  /** Nothing at the end */
  abstract next(): Promise<Buffer | undefined>;
  abstract cancel(reason: unknown): void;

  /** If it is all there */
  atOnce(): Buffer | null {
    return null;
  }

  protected async gather(): Promise<Buffer> {
    const parts: Buffer[] = [];
    for (let part = await this.next(); part !== undefined; part = await this.next()) parts.push(part);
    return Buffer.concat(parts);
  }

  whole(): Promise<Buffer> {
    return (this.all ??= this.gather());
  }
}

export class $Drawn extends $Source {
  constructor(
    private readonly draw: () => Promise<Buffer | undefined>,
    private readonly drop: (reason: unknown) => void,
  ) {
    super();
  }

  next(): Promise<Buffer | undefined> {
    return this.draw();
  }

  cancel(reason: unknown): void {
    this.drop(reason);
  }
}

function inOnePiece(source: $Source): $Source {
  let isOver = false;
  return new $Drawn(async () => (isOver ? undefined : ((isOver = true), await source.whole())), reason => {});
}

function drawnFrom<S>(source: Own<S>): $Source {
  const it = $$asyncIterator(source);
  const draw = async (): Promise<Buffer | undefined> => {
    const step = await it.next();
    return step.done ? undefined : Buffer.$of(bytesOf(step.value));
  };
  return new $Drawn(draw, reason => void $asPromise($$closed(it)).catch(() => {}));
}

export class $Arriving extends $Source {
  private readonly parts: Buffer[] = [];
  private size = 0;
  private waiting: Promise<Buffer | undefined> | null = null;
  private failure: unknown = undefined;
  private hasFailed = false;
  private isComplete = false;
  private takesAll = false;
  isWanted = false;

  constructor(
    private readonly want: () => void,
    private readonly drop: () => void,
  ) {
    super();
  }

  /** Whether there is room for more */
  add(bytes: Uint8Array, isLast: boolean): boolean {
    if (bytes.length > 0) this.parts.push(Buffer.$of(bytes.slice()));
    this.size += bytes.length;
    this.isComplete = isLast;
    if (this.waiting !== null && (isLast || !this.takesAll)) $tellLater(() => this.handOver());
    return isLast || this.takesAll || this.size < 262144;
  }

  private handOver(): void {
    const { waiting, parts } = this;
    if (waiting === null || !(this.isComplete || (parts.length > 0 && !this.takesAll))) return;
    this.waiting = null;
    this.size = 0;
    waiting.$accept(parts.length > 1 ? Buffer.concat(parts.splice(0)) : parts.pop());
    if (this.isComplete) this.drop();
  }

  fail(reason: unknown): void {
    this.failure = reason;
    this.hasFailed = true;
    this.waiting?.$fail(reason);
    this.waiting = null;
  }

  next(): Promise<Buffer | undefined> {
    if (this.hasFailed) return Promise.reject(this.failure);
    const made = new Promise<Buffer | undefined>();
    this.waiting = made;
    this.isWanted = true;
    this.handOver();
    this.want();
    return made;
  }

  atOnce(): Buffer | null {
    if (!this.isComplete || this.isWanted || this.hasFailed) return null;
    this.drop();
    return Buffer.concat(this.parts.splice(0));
  }

  cancel(reason: unknown): void {
    this.takesAll = true;
    this.parts.length = 0;
    this.drop();
  }

  protected async gather(): Promise<Buffer> {
    this.takesAll = true;
    return (await this.next()) ?? Buffer.alloc(0);
  }
}

/** What a server has been asked */
export class $Served extends $Parsed {
  constructor(
    readonly url: string,
    readonly method: string,
    fields: Fields,
    readonly body: $Source | null,
    readonly params: unknown,
  ) {
    super(fields);
  }
}

abstract class Body {
  private source: $Source | null = null;
  protected content: Bytes | null = null;
  protected isUsed = false;
  protected stream: $Streamed | null = null;
  private isText = false;
  private hasMoreToShow = false;
  /** It is read when it is needed. */
  private file: Blob | null = null;

  constructor(readonly headers: Headers) {}

  protected fill<T>(body: T): void {
    $asMade(body, it => {
      if (it === null || it === undefined) return;
      let type = "";
      if ($fits<$Source>(it)) return void (this.source = it);
      if (!$isOpened() && $mentions("node:stream/web") && $fits<ReadableStream>(it)) return void (this.stream = $flowFrom(it));
      if (($mentions("function*") || $mentions("streams()")) && $kindOf(it) !== $Kind.Record && $hasMember(it, "@@asyncIterator")) return void (this.source = drawnFrom(it));
      if ($mentions("function*") && $mentions("async") && $kindOf(it) === $Kind.Function) return check($kindAndNameOfMade(it).startsWith("AsyncGenerator")), this.fill($calledWith(body, undefined, (i: int) => undefined, 0));
      if (it instanceof FormData) {
        const boundary = "----WebKitFormBoundary" + Buffer.from($someBytes(16)).toString("hex");
        type = "multipart/form-data; boundary=" + boundary;
        this.content = it.$inParts(boundary);
      } else if ($mentions("%$$servesBodies") && $kindOf(it) === $Kind.Record && (this.stream = plainly(ofStreams("from", it))) !== null) {
        return;
      } else {
        if (it instanceof URLSearchParams) type = "application/x-www-form-urlencoded;charset=UTF-8";
        else if (it instanceof Blob) type = it.$typeToSend();
        if (it instanceof Blob && $mentions("node:bun/files") && it.$isFile()) (this.file = it), (this.content = new Uint8Array(0));
        else this.content = $kindOf(it) === $Kind.List ? joined(it) : bytesOf(it);
        this.isText = typeof it === "string" || it instanceof Blob;
        this.hasMoreToShow = it instanceof Blob && (it instanceof File || it.type !== "");
      }
      if (type !== "" && !this.headers.$fields.has(CONTENT_TYPE)) this.headers.$fields.append(CONTENT_TYPE, valueOf(type));
    });
  }

  protected takeOver(other: Body): void {
    this.source = other.source;
    if (this.source !== null) this.source.isShared = true;
    this.content = other.content;
    this.file = other.file;
    this.isText = other.isText;
    this.hasMoreToShow = other.hasMoreToShow;
    this.stream = other.stream?.split() ?? null;
  }

  protected mustBeUnused(): void {
    if (this.bodyUsed) throw new $CodedTypeError("ERR_BODY_ALREADY_USED", "Body is disturbed or locked");
  }

  private take(): Bytes {
    if (this.isUsed) throw new $CodedTypeError("ERR_BODY_ALREADY_USED", "Body already used");
    const bytes = this.content;
    this.isUsed = bytes !== null;
    if ($mentions("node:bun/files") && this.file !== null) return (this.content = null), this.file.$contents();
    this.content = null;
    return bytes ?? new Uint8Array(0);
  }

  $taken(): Bytes {
    check(this.stream === null && this.source === null);
    return this.take();
  }

  /** Null unless it comes bit by bit. It is used then. */
  $source(): $Source | null {
    const { source } = this;
    if (this.stream !== null) return this.stream.read();
    if (source === null) return null;
    this.source = null;
    this.isUsed = true;
    return source.isShared ? inOnePiece(source) : source;
  }

  $file(): Blob | null {
    return this.content === null ? null : this.file;
  }

  $discard(): void {
    if (!this.bodyUsed) this.$source()?.cancel(undefined);
  }

  /** 0: none, 1: an empty one */
  $sortOfBody(): int {
    return this.source !== null || this.stream !== null || this.isUsed ? 2 : this.content === null ? 0 : Math.min(this.content.length + 1, 2);
  }

  private made<T>(make: Own<(bytes: Bytes) => T>): Promise<$Shared<T>> {
    if (this.source !== null) return madeOf(this.$source()!.whole(), make);
    if ($mentions("node:bun/files") && this.file !== null && this.stream === null) return $offThread(() => make(this.take()));
    if (this.stream === null) return settled(() => make(this.take()));
    return madeOf(this.stream.all(), make);
  }

  get body() {
    if (this.source !== null) (this.stream = flowOver(this.$source()!)), (this.isUsed = false);
    if ($mentions("node:bun/files") && this.file !== null && this.content !== null) (this.stream = flowOfFile(this.file)), (this.content = null);
    if (this.content !== null || (this.isUsed && this.stream === null)) this.stream = flowOf(this.content ?? new Uint8Array(0), this.isUsed);
    this.content = null;
    return this.stream === null ? null : faceOf(this.stream);
  }

  $usualType(): string {
    return this.content === null || this.content.length === 0 ? "" : this.isText ? "text/plain;charset=utf-8" : "application/octet-stream";
  }

  /** All of it, if that is there */
  $whole(): unknown {
    return this.stream !== null ? undefined : Buffer.$of(this.take());
  }

  get bodyUsed(): boolean {
    return this.isUsed || this.stream?.isUsed() === true;
  }

  text(): Promise<string> {
    return this.made(bytes => new TextDecoder().decode(bytes));
  }

  json<T = unknown>(): Promise<$Shared<T>> {
    return this.made(bytes => parsed<T>(bytes));
  }

  bytes(): Promise<$Uint8Array> {
    return this.made(bytes => $Uint8Array.$of(bytes.slice()));
  }

  arrayBuffer(): Promise<ArrayBuffer> {
    return this.made(bytes => $Uint8Array.$of(bytes.slice()).buffer);
  }

  blob(): Promise<Blob> {
    const isText = this.stream === null && this.source === null;
    return this.made(bytes => {
      const made = new Blob([bytes]), told = this.headers.get("content-type") ?? "", type = told !== "" ? typeReceived(told) : isText && bytes.length > 0 ? "text/plain" + UTF8 : "";
      made.$beOfType(type, type);
      return made;
    });
  }

  formData(): Promise<FormData> {
    if (!$mentions("formData")) return $$unreached(this);
    const boundary = $boundaryOf(this.headers.get("content-type") ?? "");
    if (boundary === null && !this.bodyUsed) return Promise.reject(new $CodedTypeError("ERR_FORMDATA_PARSE_ERROR", "Can't decode form data from body because of incorrect MIME type/boundary"));
    return this.made(bytes => $formFrom(bytes, boundary ?? ""));
  }

  protected showAs(p, name: string, before: string[], after: string[]): void {
    check(this.stream === null && this.file === null && this.source === null && !this.hasMoreToShow);
    const size = this.content?.length ?? 0, all = [...before, p.around("<r>headers<d>:<r> ", "", ""), ...after, ...(this.content === null ? [] : [sized(p, "Blob", size)])];
    p.lines(name + " (" + sizeText(size) + ")", all.length, i => {
      p.out.add(all[i]);
      if (i === before.length) this.headers.$show(p);
      if (i === before.length ? after.length > 0 : i + 1 < all.length) p.tinted("\x1b[0m\x1b[2m", ",");
    });
  }

  $forJson(): $Shared<$Record<unknown>> {
    return new $Record<unknown>();
  }

  private $hasMore(): void {}
}

const METHODS = " GET POST PUT DELETE HEAD OPTIONS PATCH CONNECT TRACE ";

export class Request extends Body {
  private href: string;
  private isRaw = false;
  private heeded: AbortSignal | null = null;
  /** Why it has been aborted */
  private cause = "";
  readonly method: string;
  readonly redirect: string;
  readonly cache: string;
  readonly mode: string;
  readonly credentials = "include";
  readonly referrer = "";
  readonly referrerPolicy = "";
  readonly destination = "";
  readonly integrity = "";
  $params: unknown = undefined;

  constructor(input, init?) {
    const from = $asMade(input, (it): Request | null => (it instanceof Request ? it : null)), body = option(init, "body");
    super(new Headers(input instanceof $Served ? input : (headersIn(init) ?? from?.headers)));
    if (input instanceof $Served) {
      this.href = input.url;
      this.isRaw = true;
      this.method = input.method;
      this.redirect = "manual";
      this.cache = "default";
      this.mode = "navigate";
      this.$params = input.params;
      this.fill(input.body);
      return;
    }
    const url = from?.url ?? $textOf(input);
    $asMade(input, it => check(typeof it === "string" || it instanceof Request || it instanceof URL));
    if (url === "") throw new TypeError("Failed to construct 'Request': url is required.");
    if (!URL.canParse(url)) throw new $CodedTypeError("ERR_INVALID_URL", "Failed to construct 'Request': Invalid URL \"" + url + '"');
    const method: string = option(init, "method") || (from?.method ?? "GET"), upper = asciiUpper(method) ?? "";
    check(METHODS.includes(" " + upper + " "));
    this.href = new URL(url).href;
    this.method = upper;
    this.heeded = option(init, "signal") ?? from?.signal ?? null;
    this.redirect = option(init, "redirect") ?? from?.redirect ?? "follow";
    this.cache = option(init, "cache") ?? from?.cache ?? "default";
    this.mode = option(init, "mode") ?? from?.mode ?? "cors";
    check(["follow", "manual", "error"].includes(this.redirect) && ["same-origin", "no-cors", "cors", "navigate"].includes(this.mode));
    check(["default", "no-store", "reload", "no-cache", "force-cache", "only-if-cached"].includes(this.cache));
    if (body !== undefined || from === null) this.fill(body);
    else from.mustBeUnused(), this.takeOver(from);
  }

  get url(): string {
    if (this.isRaw) this.href = URL.parse(this.href)?.href ?? this.href;
    this.isRaw = false;
    return this.href;
  }

  get signal(): AbortSignal {
    return (this.heeded ??= this.cause === "" ? new AbortController().signal : AbortSignal.abort(this.$cause()));
  }

  $cause(): DOMException {
    return new DOMException(this.cause || "The connection was closed.", "AbortError");
  }

  $abort(cause: string): void {
    if (this.cause !== "") return;
    this.cause = cause;
    this.heeded?.$abort(this.$cause());
  }

  get params(): unknown {
    return this.$params;
  }

  clone(): Request {
    const made = new Request(this);
    made.$params = this.$params;
    return made;
  }

  $show(p): void {
    this.showAs(p, "Request", [p.around('<r>method<d>:<r> "', this.method, '"'), p.around('<r>url<d>:<r> "<b>', this.url, '<r>"')], []);
  }

  $inspected(p, level: int): string {
    return "Request {}";
  }

  get [Symbol.toStringTag](): string {
    return "Request";
  }
}

export function $$wholeBody(of: unknown): unknown {
  return of instanceof Request ? of.$whole() : (of as Response).$whole();
}

export function $fetched(status: int, statusText: string, fields: Fields, url: string, isRedirected: boolean, isNull: boolean, body: $Source | null): Response {
  const made = new Response(isNull ? null : (body ?? ""), { statusText, headers: new $Parsed(fields) });
  return made.$comesFrom(status, url, isRedirected);
}

export class Response extends Body {
  private code: int;
  readonly statusText: string;
  private from = "";
  private isRedirected = false;

  constructor(body?, init?) {
    super(new Headers(headersIn(init)));
    const status: number = option(init, "status") ?? 200;
    check(Number.isSafeInteger(status));
    if (status !== 101 && !(status >= 200 && status <= 599)) throw new RangeError("The status provided (" + status + ") must be 101 or in the range of [200, 599]");
    this.code = Math.trunc(status);
    this.statusText = option(init, "statusText") ?? "";
    this.fill(body);
  }

  static json<T>(data: T, init?): Response {
    check(typeof data !== "bigint");
    const text = JSON.stringify(data), made = new Response(text, init);
    check(text !== undefined);
    if (!made.headers.$fields.has(CONTENT_TYPE)) made.headers.$fields.append(CONTENT_TYPE, valueOf("application/json;charset=utf-8"));
    return made;
  }

  static redirect<U>(url: U, status: number = 302): Response {
    if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError("Failed to execute 'redirect' on 'Response': Invalid status code");
    const made = new Response(null, { status });
    made.headers.$fields.set(LOCATION, fieldValue("location", URL.parse($textOf(url))?.href ?? $textOf(url)));
    return made;
  }

  static error(): Response {
    const made = new Response();
    made.code = 0;
    return made;
  }

  $comesFrom(status: int, url: string, isRedirected: boolean): Response {
    this.code = status;
    this.from = url;
    this.isRedirected = isRedirected;
    return this;
  }

  get url(): string {
    return this.from;
  }

  get redirected(): boolean {
    return this.isRedirected;
  }

  get status(): int {
    return this.code;
  }

  get ok(): boolean {
    return this.code >= 200 && this.code <= 299;
  }

  get type(): string {
    return this.code === 0 ? "error" : this.from === "" ? "default" : "basic";
  }

  clone(): Response {
    this.mustBeUnused();
    const made = new Response(null, { statusText: this.statusText, headers: this.headers });
    made.takeOver(this);
    return made.$comesFrom(this.code, this.from, this.isRedirected);
  }

  $show(p): void {
    const before = [stated(p, "ok", this.ok), p.around('<r>url<d>:<r> "<r><b>', this.from, '<r>"'), stated(p, "status", this.code), p.around('<r>statusText<d>:<r> <r>"<b>', this.statusText, '<r>"')];
    this.showAs(p, "Response", before, [stated(p, "redirected", this.isRedirected), stated(p, "bodyUsed", this.isUsed)]);
  }

  $inspected(p, level: int): string {
    return "Response {}";
  }

  get [Symbol.toStringTag](): string {
    return "Response";
  }
}
