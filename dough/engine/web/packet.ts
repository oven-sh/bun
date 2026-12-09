"use dough";
// Values in a form that another thread can be sent.
import { alsoShared, EMPTY, isInt32, isShared, stackGuard } from "dough";
import type { Ticket } from "dough";
import { DataViewObject } from "../builtins/data-view.ts";
import { timeClip } from "../builtins/date-math.ts";
import { DateObject } from "../builtins/date.ts";
import * as E from "../index.ts";
import { Block, BufferObject, JSArray, JSObject, P, realm } from "../index.ts";
import type { JS, Key } from "../index.ts";
import { Limits, MemoryObject, memoryOver, moduleFrom, ModuleObject, Pages } from "../wasm/index.ts";
import type { Module } from "../wasm/index.ts";
import { ERRORS, expectCloneableOrPort, expectTransferable, Failure, keysOfArray, MOST_COPIED, ownWay, refuse } from "./clone.ts";
import { copiedDOMException, DOMExceptionObject } from "./dom-exception.ts";

export type Packet = { kind: u8; ops: i32[]; numbers: number[]; texts: string[]; buffers: Uint8Array[]; tickets: Ticket<Packet, Packet>[] };

const enum Op {
  Undefined,
  Null,
  False,
  True,
  Int,
  Number,
  Text,
  BigInt,
  Hole,
  Known,
  /** Keys and values up to `End`. */
  Object,
  /** The names, if they have not been given yet, then the values. */
  Shaped,
  Dense,
  Array,
  Map,
  Set,
  View,
  Buffer,
  Shared,
  Date,
  RegExp,
  Wrapper,
  Error,
  DOMException,
  WasmModule,
  WasmMemory,
  WasmBuffer,
  Host,
  End,
}

const DATA_VIEW = -1;

export function makesNoSense(): never {
  E.throwType("Unable to deserialize data.");
}

export function packetOf(kind: u8, text: string): Packet {
  return { kind, ops: [0, Op.Text], numbers: [], texts: [text], buffers: [], tickets: [] };
}

export class Packing {
  private readonly known: E.JSMap = new E.JSMap(E.NO_SHAPE);
  private count = 0;
  private readonly shapes = new Map<E.Shape, i32>();
  private readonly moved: Block[] = [];
  private ops: i32[] = [];
  private numbers: number[] = [];
  private texts: string[] = [];
  private buffers: Uint8Array[] = [];

  /** `describe` gives what stands for an object of the host, or nothing. */
  constructor(
    private readonly transfer: JS[],
    private readonly describe: JS,
  ) {
    this.ops.push(this.transfer.length | 0);
    for (const each of this.transfer) {
      this.moved.push(expectTransferable(each));
      if (this.known.contains(each)) refuse("Transfer list contains duplicate ArrayBuffer");
      this.known.put(each, this.count++);
      this.numbers.push(0, 0);
      this.buffers.push(new Uint8Array(0));
    }
  }

  /** This detaches what is transferred. */
  finish(kind: u8): Packet {
    if (this.moved.some(block => block.isDetached)) refuse("ArrayBuffer in transfer list was detached during serialization");
    for (const each of this.transfer) expectTransferable(each);
    for (let i = 0; i < this.moved.length; i++) {
      this.numbers[i * 2] = this.moved[i].byteLength;
      this.numbers[i * 2 + 1] = this.moved[i].maxByteLength;
      this.buffers[i] = this.moved[i].handOver();
    }
    const ops = this.ops;
    this.ops = [];
    const numbers = this.numbers;
    this.numbers = [];
    const texts = this.texts;
    this.texts = [];
    const buffers = this.buffers;
    this.buffers = [];
    return { kind, ops, numbers, texts, buffers, tickets: [] };
  }

  add(v: JS): void {
    if (isInt32(v)) this.ops.push(Op.Int, v);
    else if (typeof v === "number") this.number(Op.Number, v);
    else if (typeof v === "string") this.text(Op.Text, v);
    else if (v instanceof JSObject) this.object(v);
    else if (v instanceof E.JSBigInt) this.text(Op.BigInt, (v.isNegative ? "-" : "+") + E.bigToString(v, 16).replace("-", ""));
    else if (v instanceof E.JSSymbol) refuse();
    else this.ops.push(v === undefined ? Op.Undefined : v === null ? Op.Null : v === true ? Op.True : Op.False);
  }

  private number(op: Op, n: number): void {
    this.ops.push(op);
    this.numbers.push(n);
  }

  private text(op: Op, s: string): void {
    this.ops.push(op);
    this.texts.push(s);
  }

  private object(o: JSObject): void {
    const known = this.known.lookUp(o);
    if (known !== EMPTY) return void this.ops.push(Op.Known, (known as number) | 0);
    stackGuard();
    if (E.isGone(o)) E.hasBeenGivenUp();
    expectCloneableOrPort(o);
    this.known.put(o, this.count++);
    if (E.isOrdinary(o) || E.isObjectPrototype(o)) this.plain(o);
    else if (o instanceof JSArray) this.array(o);
    else if (o instanceof E.Collection) this.collection(o);
    else if (o instanceof E.BufferView) this.view(o);
    else if (o instanceof BufferObject && o.block instanceof Pages && o.block.gauge !== null) this.bufferOf(o.block.memory, o);
    else if (o instanceof BufferObject) this.block(o.block);
    else if (o instanceof DateObject) this.number(Op.Date, o.time);
    else if (o instanceof E.ErrorObject) this.error(o);
    else if (o instanceof E.RegExpObject) this.pair(Op.RegExp, o.pattern.source, o.pattern.flagText);
    else if (o instanceof E.StringObject) this.around(Op.Wrapper, o.value);
    else if (o instanceof E.PrimitiveObject) this.around(Op.Wrapper, o.value);
    else if (o instanceof E.UnknownNames || o instanceof E.Seeming) this.named(o);
    else if (o instanceof ModuleObject) this.module(o.module);
    else if (o instanceof MemoryObject && o.limits.isShared) this.memory(o);
    else this.host(o);
  }

  private named(o: JSObject): void {
    this.ops.push(Op.Object);
    this.properties(o, E.enumerableKeys(o));
  }

  private module(m: Module): void {
    this.ops.push(Op.WasmModule);
    this.add(m.hasStringBuiltins);
    this.add(m.constantsFrom);
    this.add(m.digest);
    E.byteCount(m.bytes.length);
    this.buffers.push(isShared(m.bytes) ? alsoShared(m.bytes) : m.bytes.slice());
  }

  private memory(m: MemoryObject): void {
    this.ops.push(Op.WasmMemory, Number(m.limits.is64) | 0);
    this.numbers.push(m.pages(), m.most());
    this.buffers.push(m.block.share());
    this.buffers.push(m.block instanceof Pages && m.block.gauge !== null ? alsoShared(m.block.gauge) : new Uint8Array(0));
  }

  private bufferOf(m: MemoryObject, buffer: BufferObject): void {
    this.ops.push(Op.WasmBuffer, Number(buffer.maxByteLength() >= 0) | 0);
    this.memory(m);
  }

  private pair(op: Op, a: string, b: string): void {
    this.text(op, a);
    this.texts.push(b);
  }

  private around(op: Op, v: JS): void {
    this.ops.push(op);
    this.add(v);
  }

  private host(o: JSObject): void {
    this.around(Op.Host, (ownWay(o) === undefined ? undefined : E.call1(this.describe, undefined, o)) ?? refuse());
  }

  private properties(o: JSObject, keys: Key[]): void {
    for (const key of keys) {
      if (!o.hasOwn(key)) continue;
      this.add(typeof key === "number" ? 0 + key : E.keyToValue(key));
      this.add(E.seen(o, key));
    }
    this.ops.push(Op.End);
  }

  /** A hole stands for what has been deleted in the meantime. */
  private plain(o: JSObject): void {
    if (ownWay(o) !== undefined) return this.host(o);
    const shape = o.shape;
    const summary = shape.isDict ? null : E.summaryOf(o);
    if (summary === null || !summary.isPlain || shape.count > 128) {
      this.ops.push(Op.Object);
      return this.properties(o, E.enumerableKeys(o));
    }
    const given = this.shapes.get(shape);
    this.ops.push(Op.Shaped, given ?? this.shapes.size | 0);
    if (given === undefined) {
      this.shapes.set(shape, this.shapes.size | 0);
      this.ops.push(shape.count);
      for (const name of summary.names) this.texts.push(name as string);
    }
    for (let i = 0; i < shape.count; i++) {
      if (o.shape === shape) this.add(o.slot(i));
      else if (o.hasOwn(summary.names[i] as Atom)) this.add(o.getProp(summary.names[i] as Atom));
      else this.ops.push(Op.Hole);
    }
  }

  private array(a: JSArray): void {
    if (!a.isSimple() || a.shape.count > 0) {
      this.number(Op.Array, 0 + a.length);
      return this.properties(a, keysOfArray(a));
    }
    const count = a.elems.length;
    this.ops.push(Op.Dense, count | 0);
    for (let i = 0; i < count; i++) {
      const now = !a.sparse ? (i < a.elems.length ? a.elems[i] : EMPTY) : a.hasOwn(i) ? a.getProp(i) : EMPTY;
      if (now === EMPTY) this.ops.push(Op.Hole);
      else this.add(now);
    }
  }

  private collection(c: E.Collection): void {
    const isMap = c instanceof E.JSMap;
    const all = new E.CollectionIterator(c, E.Gives.Entries);
    this.ops.push(isMap ? Op.Map : Op.Set);
    for (let e = all.stepEntry(); e.first !== EMPTY; e = all.stepEntry()) {
      this.add(e.first);
      if (isMap) this.add(e.second);
    }
    this.ops.push(Op.End);
    this.properties(c, E.enumerableKeys(c));
  }

  private view(v: E.BufferView): void {
    if (v.isOutOfBounds()) refuse();
    this.ops.push(Op.View, v instanceof E.TypedArray ? v.kind : DATA_VIEW);
    this.numbers.push(v.offset, v.fixedBytes);
    this.object(v.buffer);
  }

  private block(block: Block): void {
    if (block.isDetached || (!block.isShared && block.byteLength > MOST_COPIED)) refuse();
    this.number(block.isShared ? Op.Shared : Op.Buffer, block.maxByteLength);
    E.byteCount(block.byteLength);
    this.buffers.push(block.isShared ? block.share() : block.contents().slice());
  }

  private error(e: E.ErrorObject): void {
    if (e instanceof DOMExceptionObject) return this.pair(Op.DOMException, e.name, e.message);
    const { kind, message, line, column, url, stack } = new Failure(e);
    this.ops.push(Op.Error, kind | 0, line | 0, column | 0);
    for (const text of [message, url, stack]) this.add(text);
  }
}

export class Unpacking {
  private readonly known: JS[] = [];
  private readonly shapes: E.Shape[] = [];
  private op = 0;
  private numberAt = 0;
  private textAt = 0;

  /** `revive` makes an object of the host from what stands for it. */
  constructor(
    private readonly from: Packet,
    private readonly revive: JS,
  ) {
    this.from.buffers.reverse();
    for (let left = this.nextOp(); left > 0; left--) {
      const size = this.size() as E.Size;
      this.known.push(E.newBuffer(new Block(this.bytes(), size, this.size())));
    }
  }

  private nextOp(): i32 {
    return this.op < this.from.ops.length ? this.from.ops[this.op++] : makesNoSense();
  }

  private number(): number {
    return this.numberAt < this.from.numbers.length ? this.from.numbers[this.numberAt++] : makesNoSense();
  }

  private size(): E.SizeOrAll {
    const n = this.number();
    return Number.isInteger(n) && n >= -1 && n <= E.MAX_BYTE_LENGTH ? ((0 + n) as E.SizeOrAll) : makesNoSense();
  }

  private text(): string {
    return this.textAt < this.from.texts.length ? this.from.texts[this.textAt++] : makesNoSense();
  }

  private memory(): MemoryObject {
    return memoryOver(this.bytes(), this.bytes(), new Limits(this.size(), this.size(), true, this.nextOp() === 1)) ?? makesNoSense();
  }

  private bytes(): Uint8Array {
    return this.from.buffers.pop() ?? makesNoSense();
  }

  private remember<T extends JSObject>(o: T): T {
    this.known.push(o);
    return o;
  }

  private isAt(op: Op): boolean {
    if (this.nextOp() === op) return true;
    this.op--;
    return false;
  }

  next(): JS {
    const op = this.nextOp();
    switch (op) {
      case Op.Undefined:
        return undefined;
      case Op.Null:
        return null;
      case Op.False:
        return false;
      case Op.True:
        return true;
      case Op.Int:
        return this.nextOp();
      case Op.Number:
        return this.number();
      case Op.Text:
        return this.text();
      case Op.BigInt: {
        const text = this.text();
        const size = E.bigFromString("0x" + text.slice(1)) ?? makesNoSense();
        return text.startsWith("-") ? E.bigOp(E.Arith.Sub, E.BIG_ZERO, size) : size;
      }
      case Op.Known: {
        const which = this.nextOp();
        return which >= 0 && which < this.known.length ? this.known[which] : makesNoSense();
      }
      default:
        stackGuard();
        return this.object(op);
    }
  }

  private object(op: i32): JSObject {
    switch (op) {
      case Op.Object:
        return this.properties(this.remember(E.newObject()));
      case Op.Shaped:
        return this.shaped();
      case Op.Dense:
        return this.dense();
      case Op.Array:
        return this.properties(this.remember(E.newArrayOfLength(Math.max(this.size(), 0), realm.arrayShape)));
      case Op.Map:
        return this.entries(this.remember(new E.JSMap(realm.mapShape)), true);
      case Op.Set:
        return this.entries(this.remember(new E.JSSet(realm.setShape)), false);
      case Op.Buffer: {
        const bytes = this.bytes();
        const size = bytes.length as E.Size;
        const most = this.size();
        return most >= 0 && most < size ? makesNoSense() : this.remember(E.newBuffer(new Block(bytes, size, most)));
      }
      case Op.Shared: {
        const bytes = this.bytes();
        return isShared(bytes) ? this.remember(E.newBuffer(Block.shared(bytes, this.size()))) : makesNoSense();
      }
      case Op.Date:
        return this.remember(new DateObject(E.rootShape(realm.intrinsic("Date.prototype")), timeClip(this.number())));
      case Op.RegExp:
        return this.remember(new E.RegExpObject(realm.regexp.shape, 1, E.patternOf(this.text(), this.text()), realm));
      case Op.DOMException:
        return this.remember(copiedDOMException(this.text(), this.text()));
      case Op.WasmModule: {
        const hasStringBuiltins = this.next() === true, from = this.next(), digest = this.next();
        if (typeof digest !== "string") makesNoSense();
        return this.remember(moduleFrom(this.bytes(), hasStringBuiltins, typeof from === "string" ? from : null, digest));
      }
      case Op.WasmMemory:
        return this.remember(this.memory());
      case Op.WasmBuffer: {
        const isResizable = this.nextOp() === 1;
        return this.nextOp() === Op.WasmMemory ? this.remember(this.memory().exposedAs(isResizable)) : makesNoSense();
      }
      case Op.Error:
        return this.error();
      default: {
        if (op !== Op.View && op !== Op.Wrapper && op !== Op.Host) makesNoSense();
        const at = this.known.push(undefined) - 1;
        const made = op === Op.View ? this.view() : E.toObject(op === Op.Wrapper ? this.next() : E.call1(this.revive, undefined, this.next()));
        this.known[at] = made;
        return made;
      }
    }
  }

  private properties(o: JSObject): JSObject {
    while (!this.isAt(Op.End)) {
      const key = this.next();
      o.create(typeof key === "string" || typeof key === "number" ? E.toKey(key) : makesNoSense(), this.next());
    }
    return o;
  }

  private shaped(): JSObject {
    const which = this.nextOp();
    if (which === this.shapes.length) {
      let made = realm.objectShape;
      for (let left = Math.min(this.nextOp(), 128); left > 0; left--) {
        const name = E.keyOfString(this.text());
        made = typeof name === "number" || made.find(name) >= 0 ? makesNoSense() : made.with(name, P.All);
      }
      this.shapes.push(made);
    }
    const shape = which >= 0 && which < this.shapes.length ? this.shapes[which] : makesNoSense();
    const o = this.remember(new E.PlainObject(shape, shape.count));
    const missing: Key[] = [];
    for (let i = 0; i < shape.count; i++) {
      if (this.isAt(Op.Hole)) {
        missing.push(shape.table.keys[i] as Key);
        continue;
      }
      const value = this.next();
      o.slots[i] = value;
    }
    for (const key of missing) o.delete(key);
    return o;
  }

  private dense(): JSObject {
    const a = this.remember(E.newArray([]));
    for (let left = this.nextOp(); left > 0; left--) {
      const value = this.isAt(Op.Hole) ? EMPTY : this.next();
      a.elems.push(value);
    }
    return a;
  }

  private entries(c: E.Collection, isMap: boolean): JSObject {
    while (!this.isAt(Op.End)) {
      const key = this.next();
      c.put(key, isMap ? this.next() : undefined);
    }
    return this.properties(c);
  }

  private view(): JSObject {
    const kind = this.nextOp();
    const offset = this.size();
    const bytes = this.size();
    const buffer = this.next();
    if (!(buffer instanceof BufferObject) || offset < 0 || offset + Math.max(bytes, 0) > buffer.byteLength()) makesNoSense();
    if (kind < DATA_VIEW || kind > E.Elem.U64 || (bytes < 0 && !buffer.block.isResizable)) makesNoSense();
    const unit = kind === DATA_VIEW ? 1 : E.sizeOfElem(kind as E.Elem);
    if (offset % unit !== 0 || Math.max(bytes, 0) % unit !== 0) makesNoSense();
    if (kind !== DATA_VIEW) return E.newView(kind as E.Elem, realm.typedShapes[kind], buffer.block, buffer, offset, bytes);
    return new DataViewObject(E.rootShape(realm.intrinsic("DataView.prototype")), buffer, offset, bytes);
  }

  private error(): JSObject {
    const e = new Failure(null);
    const textOrNull = (v: JS): string | null => (v === null || typeof v === "string" ? v : makesNoSense());
    e.kind = this.nextOp();
    if (e.kind < 0 || e.kind >= ERRORS.length) makesNoSense();
    e.line = this.nextOp() >>> 0;
    e.column = this.nextOp() >>> 0;
    e.message = textOrNull(this.next());
    e.url = textOrNull(this.next());
    e.stack = textOrNull(this.next());
    return this.remember(e.revived());
  }
}
