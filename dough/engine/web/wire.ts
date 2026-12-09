"use dough";
// Values as bytes, in the format of `bun:jsc`, `node:v8` and the channel between processes
import { bitsOf, EMPTY, floatOf, isInt32, latin1, load16, load32, load64, Narrow, stackGuard } from "dough";
import { store16, store32, store64, storeUtf16, unitsOf, utf16 } from "dough";
import { Queue } from "../../bun/net/queue.ts";
import { DataViewObject } from "../builtins/data-view.ts";
import { timeClip } from "../builtins/date-math.ts";
import { DateObject } from "../builtins/date.ts";
import * as E from "../index.ts";
import { Block, BufferObject, JSArray, JSObject, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { ERRORS, expectCloneable, Failure, MOST_COPIED, ownWay, refuse } from "./clone.ts";
import { copiedDOMException, DOMExceptionObject } from "./dom-exception.ts";
import { makesNoSense } from "./packet.ts";

const enum Tag {
  Array = 1,
  Object,
  Undefined,
  Null,
  Int,
  Zero,
  One,
  False,
  True,
  Number,
  Date,
  String = 16,
  EmptyString,
  RegExp,
  Known,
  Buffer = 21,
  View,
  TrueObject = 24,
  FalseObject,
  StringObject,
  EmptyStringObject,
  NumberObject,
  Set,
  Map,
  EndOfMap,
  EndOfSet,
  CryptoKey,
  BigInt = 47,
  BigIntObject,
  DOMException = 51,
  ResizableBuffer = 54,
  Error,
  FirstOfHost = 240,
}

const VERSION = 14;
const END = 0xffffffff;
const KNOWN_TEXT = 0xfffffffe;
const NAMES_FOLLOW = 0xfffffffd;
const NARROW = 0x80000000;
const TRACKS_LENGTH: u64 = 0xffffffffffffffffn;
/** By `Elem`. That of a `DataView` is 0. */
const VIEWS = [1, 2, 3, 4, 5, 6, 7, 12, 8, 9, 10, 11];

export class Writer {
  private readonly out = new Queue();
  private readonly objects: E.JSMap = new E.JSMap(E.NO_SHAPE);
  private readonly texts = new Map<string, int>();

  /** `encode` gives the bytes for an object of the host, null if an empty object takes its place, or nothing. `ahead` bytes are left free. */
  constructor(
    private readonly encode: JS,
    ahead: u8 = 0,
  ) {
    this.out.room(ahead).fill(0, 0, ahead);
    this.out.wrote(ahead);
    this.u32(VERSION);
  }

  finish(): Uint8Array {
    return this.out.hasGap ? refuse() : this.out.take();
  }

  private u8(n: int): void {
    this.out.room(1)[0] = n & 255;
    this.out.wrote(1);
  }

  private u32(n: int): void {
    store32(this.out.room(4), 0, n >>> 0);
    this.out.wrote(4);
  }

  private u64(n: u64): void {
    store64(this.out.room(8), 0, n);
    this.out.wrote(8);
  }

  private size(n: int): void {
    this.u32(n);
    this.u32(Math.trunc(n / 4294967296));
  }

  private index(i: int, among: int): void {
    if (among <= 0xff) return this.u8(i);
    if (among > 0xffff) return this.u32(i);
    store16(this.out.room(2), 0, i & 0xffff);
    this.out.wrote(2);
  }

  private text(s: string): void {
    const known = this.texts.get(s);
    if (known !== undefined) {
      this.u32(KNOWN_TEXT);
      return this.index(known, this.texts.size);
    }
    this.texts.set(s, this.texts.size);
    if (unitsOf(s) instanceof Narrow) {
      this.u32(s.length + NARROW);
      return this.out.addLatin1(s);
    }
    this.u32(s.length);
    const room = this.out.room(E.byteCount(s.length * 2));
    if (room.length >= s.length * 2) this.out.wrote(storeUtf16(room, 0, s));
  }

  private textOrNull(s: string | null): void {
    this.u32(s === null ? 1 : 0);
    if (s !== null) this.text(s);
  }

  private string(s: string, tag: Tag, empty: Tag): void {
    this.u8(s === "" ? empty : tag);
    if (s !== "") this.text(s);
  }

  private number(tag: Tag, n: number): void {
    this.u8(tag);
    this.u64(bitsOf(n));
  }

  private big(tag: Tag, n: E.JSBigInt): void {
    this.u8(tag);
    this.u8(n.isNegative ? 1 : 0);
    this.u32(n.size);
    for (let i = 0; i < n.size; i++) this.u64(n.digits[i]);
  }

  add(v: JS): void {
    if (isInt32(v)) {
      this.u8(v === 0 ? Tag.Zero : v === 1 ? Tag.One : Tag.Int);
      if (v !== 0 && v !== 1) this.u32(v);
    } else if (typeof v === "number") this.number(Tag.Number, v);
    else if (typeof v === "string") this.string(v, Tag.String, Tag.EmptyString);
    else if (v instanceof JSObject) this.object(v);
    else if (v instanceof E.JSBigInt) this.big(Tag.BigInt, v);
    else if (v instanceof E.JSSymbol) refuse();
    else this.u8(v === undefined ? Tag.Undefined : v === null ? Tag.Null : v === true ? Tag.True : Tag.False);
  }

  private object(o: JSObject): void {
    const known = this.objects.lookUp(o);
    if (known !== EMPTY) {
      this.u8(Tag.Known);
      return this.index((known as number) | 0, this.objects.size);
    }
    stackGuard();
    if (E.isGone(o)) E.hasBeenGivenUp();
    expectCloneable(o);
    if (o instanceof E.BufferView) this.view(o);
    this.objects.put(o, this.objects.size);
    if ((E.isOrdinary(o) || E.isObjectPrototype(o)) && ownWay(o) === undefined) this.plain(o);
    else if (o instanceof JSArray) this.array(o);
    else if (o instanceof E.Collection) this.collection(o);
    else if (o instanceof BufferObject) this.block(o.block);
    else if (o instanceof DateObject) this.number(Tag.Date, o.time);
    else if (o instanceof DOMExceptionObject) this.pair(Tag.DOMException, o.message, o.name);
    else if (o instanceof E.ErrorObject) this.error(new Failure(o));
    else if (o instanceof E.RegExpObject) this.pair(Tag.RegExp, o.pattern.source, o.pattern.flagText);
    else if (o instanceof E.StringObject) this.string(o.value, Tag.StringObject, Tag.EmptyStringObject);
    else if (o instanceof E.PrimitiveObject) this.wrapper(o.value);
    else if (!(o instanceof E.BufferView)) this.host(o);
  }

  private pair(tag: Tag, a: string, b: string): void {
    this.u8(tag);
    this.text(a);
    this.text(b);
  }

  private wrapper(v: JS): void {
    if (typeof v === "number") this.number(Tag.NumberObject, v);
    else if (typeof v === "boolean") this.u8(v ? Tag.TrueObject : Tag.FalseObject);
    else if (v instanceof E.JSBigInt) this.big(Tag.BigIntObject, v);
    else refuse();
  }

  private host(o: JSObject): void {
    const record = ownWay(o) === undefined ? undefined : E.call1(this.encode, undefined, o);
    if (record instanceof E.TypedArray) return this.out.add(record.bytes());
    if (record !== null) refuse();
    this.u8(Tag.Object);
    this.u32(END);
  }

  private properties(o: JSObject, keys: Key[]): void {
    for (const key of keys) {
      if (!o.hasOwn(key)) continue;
      this.text(E.keyText(key));
      this.add(E.seen(o, key));
    }
    this.u32(END);
  }

  private plain(o: JSObject): void {
    this.u8(Tag.Object);
    this.properties(o, E.enumerableKeys(o));
  }

  private array(a: JSArray): void {
    const length = a.length;
    const element = (i: int): void => {
      if (!a.hasOwn(i as Key)) return;
      this.u32(i);
      this.add(E.seen(a, i as Key));
    };
    this.u8(Tag.Array);
    this.u32(length);
    if (a.sparse) for (const key of a.ownKeys()) if (typeof key === "number") element(key);
    if (!a.sparse) for (let i = 0; i < length && (a.sparse || i < a.elems.length); i++) element(i);
    const names = a.shape.count === 0 ? [] : E.enumerableKeys(a).filter(key => typeof key !== "number");
    if (names.length > 0) this.u32(NAMES_FOLLOW);
    this.properties(a, names);
  }

  private collection(c: E.Collection): void {
    const isMap = c instanceof E.JSMap;
    const all = new E.CollectionIterator(c, E.Gives.Entries);
    this.u8(isMap ? Tag.Map : Tag.Set);
    for (let e = all.stepEntry(); e.first !== EMPTY; e = all.stepEntry()) {
      this.add(e.first);
      if (isMap) this.add(e.second);
    }
    this.u8(isMap ? Tag.EndOfMap : Tag.EndOfSet);
    this.properties(c, E.enumerableKeys(c));
  }

  private view(v: E.BufferView): void {
    if (v.isOutOfBounds()) refuse();
    this.u8(Tag.View);
    this.u8(v instanceof E.TypedArray ? VIEWS[v.kind] : 0);
    this.size(v.offset);
    if (v.fixedBytes < 0) this.u64(TRACKS_LENGTH);
    else this.size(v.fixedBytes);
    this.object(v.buffer);
  }

  private block(block: Block): void {
    if (block.isDetached || block.byteLength > MOST_COPIED) refuse();
    this.u8(block.isResizable ? Tag.ResizableBuffer : Tag.Buffer);
    this.size(block.byteLength);
    if (block.isResizable) this.size(block.maxByteLength);
    this.out.add(block.contents());
  }

  private error(e: Failure): void {
    this.u8(Tag.Error);
    this.u8(e.kind);
    this.textOrNull(e.message);
    this.u32(e.line);
    this.u32(e.column);
    this.textOrNull(e.url);
    this.textOrNull(e.stack);
  }
}

const DEEPEST = 40001;

export class Reader {
  private at: usize = 0;
  private version = 0;
  private depth = 0;
  private readonly objects: JS[] = [];
  private readonly texts: string[] = [];

  /** `decode` is given all bytes and the place of the tag. It gives an object of the host and the place after it. */
  constructor(
    private readonly from: E.TypedArray,
    private readonly decode: JS,
  ) {}

  value(): JS {
    if (this.from.bytes().length === 0) return null;
    this.version = this.u32();
    return this.version > VERSION ? makesNoSense() : this.next();
  }

  private take(count: number): View<Uint8Array> {
    if (!(Number.isInteger(count) && count >= 0 && count <= this.from.bytes().length - this.at)) makesNoSense();
    const start = this.at;
    this.at += (0 + count) as usize;
    return this.from.bytes().subarray(start, this.at);
  }

  private u8(): u8 {
    return this.take(1)[0];
  }

  private u32(): u32 {
    return load32(this.take(4), 0);
  }

  private number(): number {
    const n = floatOf(load64(this.take(8), 0));
    return n === n ? n : NaN;
  }

  /** -1 for the largest */
  private size(): E.SizeOrAll {
    const low = this.u32();
    const high = this.version < 10 ? 0 : this.u32();
    if (low === END && high === END) return -1;
    const n = Math.min(high, 0x1fff) * 4294967296 + low;
    return n <= E.MAX_BYTE_LENGTH ? ((0 + n) as E.SizeOrAll) : makesNoSense();
  }

  private index(among: int): int {
    const i = among <= 0xff ? this.u8() : among <= 0xffff ? load16(this.take(2), 0) : this.u32();
    return i < among ? i : makesNoSense();
  }

  private textOf(head: u32): string {
    if (head === KNOWN_TEXT) return this.texts[this.index(this.texts.length)];
    const length = head & 0x7fffffff;
    if (length > E.MAX_STRING_LENGTH) makesNoSense();
    const s = head >= NARROW ? latin1(this.take(length)) : utf16(this.take(length * 2));
    this.texts.push(s);
    return s;
  }

  private text(): string {
    return this.textOf(this.u32());
  }

  private textOrNull(): string | null {
    const isNull = this.u32();
    return isNull > 1 ? makesNoSense() : isNull === 1 ? null : this.text();
  }

  private big(): E.JSBigInt {
    const isNegative = this.u8() !== 0;
    const count = this.u32();
    const bytes = this.take(count * 8);
    if (count > E.MAX_DIGITS) makesNoSense();
    const n = new E.JSBigInt(count & 0xffffff);
    for (let i = 0; i < n.digits.length; i++) n.digits[i] = load64(bytes, i * 8);
    return n.settled(isNegative);
  }

  private remember<T extends JSObject>(o: T): T {
    this.objects.push(o);
    return o;
  }

  /** These did not use to be counted. */
  private rememberNow(o: JSObject): JSObject {
    return this.version < 14 ? o : this.remember(o);
  }

  private isAt(tag: Tag): boolean {
    if (this.u8() === tag) return true;
    this.at--;
    return false;
  }

  private next(): JS {
    const tag = this.u8();
    switch (tag) {
      case Tag.Undefined:
        return undefined;
      case Tag.Null:
        return null;
      case Tag.False:
        return false;
      case Tag.True:
        return true;
      case Tag.Zero:
        return 0;
      case Tag.One:
        return 1;
      case Tag.Int:
        return this.u32() | 0;
      case Tag.Number:
        return this.number();
      case Tag.String:
        return this.text();
      case Tag.EmptyString:
        return "";
      case Tag.BigInt:
        return this.big();
      case Tag.Known:
        return this.objects[this.index(this.objects.length)];
      case Tag.View:
        return this.view();
      default: {
        stackGuard();
        if (++this.depth > DEEPEST) E.throwRange("Maximum call stack size exceeded.");
        const made = this.object(tag);
        this.depth--;
        return made;
      }
    }
  }

  private object(tag: u8): JSObject {
    switch (tag) {
      case Tag.Object:
        return this.properties(this.remember(E.newObject()));
      case Tag.Array:
        return this.array();
      case Tag.Map:
        return this.entries(this.remember(new E.JSMap(realm.mapShape)), Tag.EndOfMap);
      case Tag.Set:
        return this.entries(this.remember(new E.JSSet(realm.setShape)), Tag.EndOfSet);
      case Tag.Buffer:
      case Tag.ResizableBuffer: {
        const size = this.size();
        const most = tag === Tag.Buffer ? -1 : this.size();
        if (size < 0 || (tag === Tag.ResizableBuffer && most < size)) makesNoSense();
        return this.remember(E.newBuffer(new Block(this.take(size).slice(), size as E.Size, most)));
      }
      case Tag.TrueObject:
      case Tag.FalseObject:
        return this.remember(E.toObject(tag === Tag.TrueObject));
      case Tag.StringObject:
        return this.remember(E.toObject(this.text()));
      case Tag.EmptyStringObject:
        return this.remember(E.toObject(""));
      case Tag.NumberObject:
        return this.remember(E.toObject(this.number()));
      case Tag.BigIntObject:
        return this.remember(E.toObject(this.big()));
      case Tag.Date:
        return this.rememberNow(new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), timeClip(this.number())));
      case Tag.RegExp: {
        const source = this.text();
        const flags = this.text();
        const pattern = E.attempt<E.Pattern>(() => E.patternOf(source, flags), makesNoSense);
        return this.rememberNow(new E.RegExpObject(realm.regexp.shape, 1, pattern, realm));
      }
      case Tag.DOMException: {
        const message = this.text();
        return this.rememberNow(copiedDOMException(this.text(), message));
      }
      case Tag.Error:
        return this.rememberNow(this.error());
      default:
        return tag === Tag.CryptoKey || tag >= Tag.FirstOfHost ? this.rememberNow(this.host()) : makesNoSense();
    }
  }

  private host(): JSObject {
    const both = E.attempt<JS>(() => E.call2(this.decode, undefined, this.from, this.at - 1), makesNoSense);
    if (!(both instanceof JSArray)) makesNoSense();
    this.take(E.toNumber(both.getProp(1)) - this.at);
    return E.toObject(both.getProp(0));
  }

  private properties(o: JSObject): JSObject {
    for (let head = this.u32(); head !== END; head = this.u32()) {
      const key = E.keyOfString(this.textOf(head));
      o.create(key, this.next());
    }
    return o;
  }

  private array(): JSObject {
    const a = this.remember(E.newArrayOfLength(this.u32(), realm.arrayShape));
    for (let i = this.u32(); i !== END; i = this.u32()) {
      if (i === NAMES_FOLLOW) return this.properties(a);
      a.create(E.keyOfInt(i), this.next());
    }
    return a;
  }

  private entries(c: E.Collection, end: Tag): JSObject {
    while (!this.isAt(end)) {
      const key = this.next();
      c.put(key, end === Tag.EndOfMap ? this.next() : undefined);
    }
    return this.properties(c);
  }

  private view(): JS {
    const which = this.u8();
    const kind = VIEWS.indexOf(which);
    const offset = this.size();
    const bytes = this.size();
    const buffer = this.next();
    if (!(buffer instanceof BufferObject) || offset < 0 || offset + Math.max(bytes, 0) > buffer.byteLength()) makesNoSense();
    if ((kind < 0 && which !== 0) || (bytes < 0 && !buffer.block.isResizable)) makesNoSense();
    const unit = kind < 0 ? 1 : E.sizeOfElem(kind as E.Elem);
    if (Math.max(bytes, 0) % unit !== 0) makesNoSense();
    if (offset % unit !== 0) return null;
    if (kind >= 0) return this.remember(E.newView(kind as E.Elem, realm.typedShapes[kind], buffer.block, buffer, offset, bytes));
    return this.remember(new DataViewObject(E.rootShape(realm.intrinsic("DataView.prototype")), buffer, offset, bytes));
  }

  private error(): JSObject {
    const e = new Failure(null);
    e.kind = this.u8();
    if (e.kind >= ERRORS.length) makesNoSense();
    e.message = this.textOrNull();
    e.line = this.u32();
    e.column = this.u32();
    e.url = this.textOrNull();
    e.stack = this.textOrNull();
    return e.revived();
  }
}
