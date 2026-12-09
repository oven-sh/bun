"use dough";
import { alsoShared, copyFixed, extend, farBytes, fixed, fixedOf, hasRoomFor, isFar, isShared, moreOf, sharedBytes, weak } from "dough";
import { atomicExchange, atomicLoad, compareExchange, int, u64 } from "dough";
import * as E from "../index.ts";
import { Block, BufferObject, ErrorObject, JSObject, Loose, P, realm, Shape } from "../index.ts";
import type { JS } from "../index.ts";
import { Body, canBraid, DefType, ExportedFunction, FUNCREF, H, heapOf, Limits, machine, Module, MOST_ELEMENTS, MOST_PAGES, TableType, topOf, Trap } from "./index.ts";
import { AT_HAND, NOTHING, RANKS, Struct, T, tightened, TypesAtHand, viaRegisters, webAssemblyIn } from "./index.ts";
import type { ValType } from "./index.ts";

export function protoIn(r: E.Realm, name: string): JSObject {
  webAssemblyIn(r);
  return r.intrinsic("WebAssembly." + name + ".prototype");
}

export function shapeOf(name: string): Shape {
  return E.rootShape(protoIn(realm, name));
}

/** WebAssembly cannot catch this either. */
export class TrapError extends ErrorObject {}

/** What JavaScript gets for it. */
export function outward(thrown: unknown): unknown {
  if (!(thrown instanceof Trap)) return thrown;
  const e = new TrapError(shapeOf("RuntimeError"));
  e.append("message", thrown.message, P.Hidden);
  e.about = E.About.Evaluating;
  return e;
}

export function fail(kind: string, message: string): never {
  const e = realm.newError(protoIn(realm, kind), message);
  e.about = E.About.Evaluating;
  throw e;
}

/**
 * How compiled code calls what it does not know. What would be in the first four registers is given, and the first of the result is returned.
 * All else, and all references, are in the registers that are free, where they would be if all were.
 */
export type Call = Landing<(f: Func, a: u64, b: u64, c: u64, d: u64) => u64>;

export abstract class Func {
  readonly typeId: i32;
  /** Where the interpreter begins, or 0 if that is not known yet or not how it is called. */
  entry: u32 = 0;
  wrapper: ExportedFunction | null = null;
  box: Struct | null = null;
  /** See `Ranks` */
  rank: u32 = 0;
  /** Where copies find its copy, or 0 */
  slot: u16 = 0;
  call: Call = viaRegisters;
  /** If it does nothing but call this */
  plain: JSObject | null = null;
  /** And has nothing to do with anything but a few `i32` */
  isPlainHost = false;

  constructor(
    readonly type: DefType,
    /** Null if it is not for the interpreter. */
    readonly instance: Instance | null,
    readonly index: u32,
  ) {
    this.typeId = type.id;
  }

  /** The arguments are in the registers from `at` on, and there the results go. */
  abstract invoke(at: u32): void;
}

const PAGE = 65536;

export class Pages extends Block {
  /** Of what is far and shared: the length, and a lock. Each thread has as much as it has asked for. */
  gauge: Uint8Array | null = null;

  staysIfPinned(): boolean {
    return false;
  }

  constructor(
    readonly memory: MemoryObject,
    maxByteLength: E.SizeOrAll,
  ) {
    super(new Uint8Array(0), 0, maxByteLength);
    this.isShared = memory.limits.isShared;
  }

  withRoomFor(length: E.Size): Uint8Array {
    if (!this.memory.isFar) return super.withRoomFor(length);
    hasGrown(length - this.bytes.length);
    const more = moreOf(this.bytes, length);
    if (more.length < length) E.throwRange("Out of memory");
    return more;
  }

  /** To the bytes that it has been given */
  adjust(): void {
    this.lengthen(alsoShared(this.bytes));
  }

  catchUp(): void {
    "use noinline";
    const length = Math.min(int(atomicLoad(this.gauge!, 0, 3) & 0x1ffffffffn), this.maxByteLength);
    if (length > this.bytes.length) this.lengthen(moreOf(this.bytes, length));
  }

  growFrom(now: E.Size, length: E.Size): boolean {
    if (this.gauge === null) return super.growFrom(now, length);
    while (compareExchange(this.gauge, 8, 2, 0n, 1n) !== 0n) {}
    const isLatest = atomicLoad(this.gauge, 0, 3) === u64(now);
    if (isLatest) this.lengthen(moreOf(this.bytes, length));
    if (isLatest) atomicExchange(this.gauge, 0, 3, u64(this.bytes.length));
    atomicExchange(this.gauge, 8, 2, 0n);
    if (!isLatest) this.catchUp();
    else if (this.bytes.length < length) E.throwRange("Out of memory");
    else hasGrown(length - now);
    return isLatest;
  }

  settle(): void {
    if (!this.memory.isFar) super.settle();
  }

  isPinned(): boolean {
    return true;
  }

  /** So that instances can have the address. */
  allocate(length: E.Size): Uint8Array {
    return this.isShared ? super.allocate(length) : sharedBytes(length);
  }

  latest(): Block {
    return this.memory.block;
  }

  mostRoom(): E.SizeOrAll {
    return this.memory.most() * PAGE;
  }

  grow(length: E.Size): boolean {
    return length % PAGE === 0 && super.grow(length);
  }

  resizeOnRequest(length: E.Size): void {
    if (length % PAGE !== 0 || length < this.byteLength || this.memory.enlarge((length - this.byteLength) / PAGE) < 0) {
      E.throwRange("ArrayBuffer resize failed with new byte length " + length);
    }
  }
}

/** There can be several for a memory that is shared. */
class SharedBuffer extends BufferObject {
  constructor(
    private readonly memory: MemoryObject,
    private readonly length: E.Size,
    private readonly most: E.SizeOrAll,
  ) {
    super(realm.sharedBufferShape, memory.block);
  }

  byteLength(): E.Size {
    return this.most < 0 ? this.length : this.block.byteLength;
  }

  latestLength(): E.Size {
    return this.most < 0 ? this.length : this.memory.size();
  }

  maxByteLength(): E.SizeOrAll {
    return this.most;
  }
}

/** It does not keep them alive. */
export class Instances {
  private all: Weak<Instance> = weak<Instance>(1);
  private count = 0;

  each(visit: (instance: Instance) => void): void {
    for (const instance of this.all) if (instance != null) visit(instance);
  }

  add(instance: Instance): void {
    if (this.count === this.all.length) {
      const alive: Instance[] = [];
      this.each(other => void alive.push(other));
      this.all = weak<Instance>(alive.length * 2 + 2);
      for (this.count = 0; this.count < alive.length; this.count++) this.all[this.count] = alive[this.count];
    }
    this.all[this.count++] = instance;
  }
}

const NO_BYTES: Lasting<Uint8Array> = new Uint8Array(0);

const far: Weak<MemoryObject> = weak<MemoryObject>(32);
const LEFT_TO_OTHERS = 400 * 2 ** 30;
let place = 0;
let refused = 0;

let untilCollection = 1 << 28;

/** The collector does not see it. */
function hasGrown(by: int): void {
  if ((untilCollection -= by) > 0) return;
  E.collectAll();
  untilCollection = 1 << 28;
  for (const m of far) if (m != null) untilCollection += m.block.byteLength;
}

export function canGoFar(): boolean {
  return canBraid() && hasRoomFor(LEFT_TO_OTHERS);
}

function hasPlace(): boolean {
  for (place = 0; place < far.length; place++) if (far[place] == null) return true;
  return false;
}

export class MemoryObject extends Loose {
  block: Block;
  /** Those that have it as their first. */
  private readonly users = new Instances();
  /** All its bytes. If it is shared: those that it has had lately, provided it is far. */
  view: Lasting<Uint8Array> = NO_BYTES;
  private buffer: BufferObject | null = null;
  private isResizable = false;
  /** What lies beyond its end cannot be touched. */
  isFar = false;

  constructor(
    shape: Shape,
    readonly limits: Limits,
  ) {
    "use open";
    super(shape);
    this.block = new Pages(this, limits.isShared ? this.most() * PAGE : -1);
  }

  /** In bytes */
  size(): E.Size {
    if (this.isFar && this.limits.isShared) this.catchUp();
    return this.block.byteLength;
  }

  private catchUp(): void {
    "use noinline";
    (this.block as Pages).catchUp();
    if (this.view.length !== this.block.byteLength) this.show(this.block.byteLength);
  }

  pages(): int {
    return Math.trunc(this.size() / PAGE);
  }

  most(): int {
    return this.limits.most < 0 ? MOST_PAGES : (Math.min(this.limits.most, MOST_PAGES) as int);
  }

  /** The buffer that there was is detached, unless it is shared. */
  private renew(): void {
    this.buffer = null;
    if (this.limits.isShared) return;
    const next = new Pages(this, this.isResizable ? this.most() * PAGE : -1);
    next.takeOver(this.block);
    this.block = next;
  }

  /** The size before, or -1. */
  enlarge(more: number): int {
    for (;;) {
      const before = this.pages();
      if (more > this.most() - before) return -1;
      const length = (before + ((0 + more) as int)) * PAGE;
      const moves = !this.isFar && length > this.block.bytes.length;
      if (moves && !hasRoomFor(length * 2)) E.collectAll();
      if (moves && !hasRoomFor(length * 2)) return -1;
      if (this.buffer !== null && !this.isResizable) this.renew();
      if (!this.block.growFrom(before * PAGE, length)) continue;
      this.show(length);
      return before;
    }
  }

  private show(length: E.Size): void {
    if ((this.limits.isShared && !this.isFar) || !isShared(this.block.bytes)) return;
    const room: Lasting<Uint8Array> = alsoShared(this.block.bytes);
    this.view = room.subarray(0, length);
    this.users.each(instance => void (instance.view = this.view));
  }

  isFirstOf(instance: Instance): void {
    instance.memory = this;
    instance.view = this.view;
    this.users.add(instance);
    if (!this.isFar && !instance.module.needsTests) instance.machine.needsTests(instance.module);
  }

  /** While it is empty. */
  goFar(): void {
    if (this.limits.is64 || !canGoFar()) return;
    if (!hasPlace() && refused++ % far.length === 0) E.collectAll();
    if (!hasPlace()) return;
    refused = 0;
    far[place] = this;
    this.isFar = true;
    this.block.bytes = farBytes();
    if (this.limits.isShared) (this.block as Pages).gauge = sharedBytes(16);
  }

  /** Another object has it already. */
  takeShareOf(block: Block): void {
    this.block = block;
    this.isFar = isFar(block.bytes);
    this.show(this.size());
  }

  exposed(): BufferObject {
    if (this.buffer !== null && this.buffer.latestLength() === this.size()) return this.buffer;
    if (!this.limits.isShared) return (this.buffer = E.newBuffer(this.block));
    const made = new SharedBuffer(this, this.size(), this.isResizable ? this.most() * PAGE : -1);
    E.freeze(made, true);
    return (this.buffer = made);
  }

  exposedAs(isResizable: boolean): BufferObject {
    if (this.isResizable === isResizable) return this.exposed();
    this.isResizable = isResizable;
    this.renew();
    return this.exposed();
  }
}

export function pagesOf(m: MemoryObject): i32 {
  "use noinline";
  return m.pages() | 0;
}

export function newMemory(shape: Shape, limits: Limits): MemoryObject {
  const m = new MemoryObject(shape, limits);
  m.goFar();
  if (m.enlarge(limits.least) < 0) E.throwRange("Out of memory");
  return m;
}

/** The bytes are what `share` has given in another thread. */
export function memoryOver(bytes: Own<Uint8Array>, gauge: Own<Uint8Array>, limits: Limits): MemoryObject | null {
  const m = new MemoryObject(shapeOf("Memory"), limits), pages = m.block as Pages;
  if (isFar(bytes) && isShared(gauge) && gauge.length === 16) {
    pages.bytes = bytes;
    pages.gauge = gauge;
    pages.adjust();
    m.takeShareOf(pages);
    return m;
  }
  if (!isShared(bytes) || bytes.length !== m.most() * PAGE + 16) return null;
  m.block = Block.shared(bytes, m.most() * PAGE);
  return m;
}

export class TableObject extends Loose {
  /** One of the two is in use. */
  readonly funcs: (Func | null)[] = [];
  readonly values: JS[] = [];
  readonly holdsFuncs: boolean;
  readonly is64: boolean;
  /** Those that have noted what is theirs. */
  private readonly users = new Instances();

  constructor(
    shape: Shape,
    readonly type: TableType,
  ) {
    super(shape);
    this.holdsFuncs = topOf(heapOf(type.elem)) === H.Func;
    this.is64 = type.limits.is64;
  }

  size(): u32 {
    return this.holdsFuncs ? this.funcs.length : this.values.length;
  }

  at(i: u32): JS {
    return this.holdsFuncs ? this.funcs[i] : this.values[i];
  }

  put(i: u32, v: JS): void {
    if (!this.holdsFuncs) return void (this.values[i] = v);
    this.funcs[i] = v as Func | null;
    this.users.each(instance => {
      if (i < instance.own.length) instance.own[i] = 0n;
      if (i < instance.ranks.length) instance.ranks[i] = 0;
      if (i < instance.ways.length) instance.ways[i] = 0;
    });
  }

  noteRank(instance: Instance, i: u32, f: Func): void {
    if (instance.own.length + instance.ranks.length === 0) this.users.add(instance);
    if (i >= instance.ranks.length) instance.ranks = this.longer(instance.ranks);
    instance.ranks[i] = f.rank;
    if (f.slot === 0) return;
    if (i >= instance.ways.length) instance.ways = this.longer(instance.ways);
    instance.ways[i] = ((f.rank & -RANKS) | f.slot) >>> 0;
  }

  private longer(list: Fixed<u32>): Fixed<u32> {
    const more = fixed<u32>(Math.max(this.funcs.length, list.length * 2), 0);
    copyFixed(more, 0, list, 0, list.length);
    return more;
  }

  noteOwn(instance: Instance, i: u32, word: u64): void {
    if (instance.own.length + instance.ranks.length === 0) this.users.add(instance);
    if (i >= instance.own.length) {
      const more = fixed<u64>(Math.max(this.funcs.length, instance.own.length * 2), 0n);
      copyFixed(more, 0, instance.own, 0, instance.own.length);
      instance.own = more;
    }
    instance.own[i] = word;
  }

  /** The size before, or -1. */
  enlarge(more: number, v: JS): int {
    const before = this.size();
    if (before + more > (this.type.limits.most < 0 ? MOST_ELEMENTS : Math.min(this.type.limits.most, MOST_ELEMENTS))) return -1;
    if (this.holdsFuncs) extend(this.funcs, before + (more as int), v as Func | null);
    else extend(this.values, before + (more as int), v);
    return before;
  }
}

export class GlobalObject extends Loose {
  low: u64 = 0n;
  high: u64 = 0n;
  ref: JS = null;
  /** The same, if it is tight */
  tight: Struct = NOTHING;

  constructor(
    shape: Shape,
    readonly type: ValType,
    readonly isMutable: boolean,
  ) {
    super(shape);
  }

  hold(v: JS): void {
    "use inline";
    this.tight = tightened(v);
    this.ref = v;
  }
}

export class TagObject extends Loose {
  constructor(
    shape: Shape,
    readonly type: DefType,
    /** It stands for all that JavaScript throws. */
    readonly isForJS: boolean,
  ) {
    super(shape);
  }
}

/** With the tag for JavaScript, or none, it is only what a reference to an exception refers to: what is thrown is `refs[0]`. */
export class ExceptionObject extends Loose {
  readonly words: Fixed<u64>;
  readonly refs: Fixed<JS>;
  stack: JS = undefined;

  constructor(
    shape: Shape,
    readonly tag: TagObject | null,
  ) {
    super(shape);
    const count = tag === null ? 1 : tag.type.paramSlots;
    this.words = fixed<u64>(count, 0n);
    this.refs = fixed<JS>(count, null);
  }
}

const NONE_YET = fixed<u64>(0, 0n);
const NO_RANKS: Fixed<u32> = fixed<u32>(0, 0);

/** Like `TypesAtHand` */
export class StructsAtHand {
  readonly all: Tail<Fixed<Struct>>;

  constructor(count: Int<8192, 8192>) {
    this.all = fixed<Struct>(count, NOTHING);
  }
}

let noTypes: TypesAtHand | null = null;
let noStructs: StructsAtHand | null = null;

function typesAtHand(module: Module): TypesAtHand {
  if (!module.hasStructs) return (noTypes ??= new TypesAtHand(AT_HAND, NOTHING.type));
  const made = new TypesAtHand(AT_HAND, NOTHING.type);
  for (let i = 0; i < AT_HAND && i < module.types.length; i++) made.all[i] = module.types[i];
  return made;
}

export class Instance {
  readonly funcs: Func[] = [];
  readonly tables: TableObject[] = [];
  /** The first, or an empty one. */
  table: TableObject = new TableObject(shapeOf("Table"), new TableType(FUNCREF, new Limits(0, 0, false, false)));
  readonly memories: MemoryObject[] = [];
  /** `noGlobal` where `words` has all there is */
  readonly globals: Fixed<GlobalObject>;
  readonly noGlobal = new GlobalObject(shapeOf("Global"), T.I32, false);
  readonly tags: TagObject[] = [];
  /** What is dropped is empty. */
  readonly elements: Fixed<JS>[] = [];
  readonly dataLengths: u32[] = [];
  /** The first, or an empty one. */
  memory: MemoryObject;
  /** Like that of `memory` */
  view: Lasting<Uint8Array> = NO_BYTES;
  readonly machine = machine();
  /** What is about to be called from a table. */
  chosen: u64 = 0n;
  /** Of its own functions in the first table that have been called from there: the type, and the gate in the lower half. */
  own: Fixed<u64> = NONE_YET;
  /** Of the same, for compiled code */
  ranks: Fixed<u32> = NO_RANKS;
  /** The same with the slot for the place */
  ways: Fixed<u32> = NO_RANKS;
  isRanked = false;
  readonly module: Module;
  readonly types: Fixed<DefType>;
  /** Of a module with structs: the first types, and what the first globals hold */
  readonly typesAtHand: TypesAtHand;
  readonly structs: StructsAtHand;
  readonly atHand: Int<0, 8192>;
  /** By the first of the types that take as much room: a struct that nobody has yet, with the next one in `loose`, and how many to make */
  readonly blanks: Fixed<Struct>;
  readonly batches: Uint8Array;
  /** For compiled code. A C compiler leaves out what changes no number, if it knows, but a NaN has to come out quiet. */
  readonly one: u64 = 0x3ff0000000000000n;
  readonly minusOne: u64 = 0xbff0000000000000n;
  readonly zero: u64 = 0n;
  readonly minusZero: u64 = 0x8000000000000000n;
  readonly minusZero32: u64 = 0x80000000n;
  readonly one32: u64 = 0x3f800000n;
  readonly minusOne32: u64 = 0xbf800000n;
  readonly words: Tail<Fixed<u64>, 16>;

  constructor(module: Module, words: Int<256, 4000000>) {
    this.module = module;
    this.types = fixedOf<DefType>(module.types);
    this.globals = fixed<GlobalObject>(module.globals.length, this.noGlobal);
    this.typesAtHand = module.typesAtHand ??= typesAtHand(module);
    this.structs = module.hasStructs ? new StructsAtHand(AT_HAND) : (noStructs ??= new StructsAtHand(AT_HAND));
    this.atHand = module.hasStructs ? AT_HAND : 0;
    const count = module.hasStructs ? module.types.length : 0;
    this.blanks = fixed<Struct>(count, NOTHING);
    this.batches = new Uint8Array(count);
    this.words = fixed<u64>(words, 0n);
    this.memory = new MemoryObject(shapeOf("Memory"), new Limits(0, 0, false, false));
  }

  hold(global: u32, v: JS): void {
    "use inline";
    const cell = this.globals[global];
    cell.hold(v);
    if (global < this.atHand) this.structs.all[global] = cell.tight;
  }

  bodyOf(index: u32): Body {
    return this.module.bodies[index - (this.module.funcs.length - this.module.bodies.length)];
  }
}
