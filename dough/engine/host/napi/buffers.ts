"use dough";
// From napi.cpp and napi_body.rs
import { addressOf, u64, wrapU64 } from "dough";
import { callForeignWith, foreignBytes, foreignView, forgetForeign } from "dough/foreign";
import { DataViewObject } from "../../builtins/data-view.ts";
import { viewOf } from "../../builtins/typed-array.ts";
import * as E from "../../index.ts";
import { Block, BufferObject, BufferView, Elem, Loose, realm, TypedArray } from "../../index.ts";
import type { JS } from "../../index.ts";
import { mark } from "../../web/clone.ts";
import { bufferPrototype } from "../builtins.ts";
import { bytesOf } from "../system.ts";
import { Kind, Letter, Name, Status, Store } from "./shared.ts";
import { Bar, define, Env, Finalizer, give, giveWord, local, Mourner } from "./env.ts";
import { valueOf } from "./handles.ts";
import { allocate, at, C, Common, libc, low, onStack, peek, poke, poke32, size, stubAt } from "./memory.ts";
import { errorOf, notePressure, test } from "./values.ts";

/** By `napi_typedarray_type` */
const KINDS = [Elem.I8, Elem.U8, Elem.Clamped, Elem.I16, Elem.U16, Elem.I32, Elem.U32, Elem.F32, Elem.F64, Elem.I64, Elem.U64, Elem.F16];
const MOST = 0x100000000n;

class Release extends Mourner {
  constructor(
    private readonly env: Env,
    private f: u64,
    private readonly data: u64,
    private readonly hint: u64,
    private readonly takesEnv: boolean,
  ) {
    super();
  }

  private take(): u64 {
    const f = this.f;
    this.f = 0n;
    this.env.unbind(this);
    return f;
  }

  collected(): void {
    const f = this.take();
    if (this.takesEnv) this.env.finalizeCollected(f, this.data, this.hint);
    else if (f !== 0n) callForeignWith(f, this.data, this.hint, 0n, 0n);
  }

  cleanUp(): void {
    const f = this.take();
    if (f !== 0n) callForeignWith(f, this.env.address, this.data, this.hint, 0n);
  }
}

class Lent extends Block {
  isOurs(): boolean {
    return false;
  }

  staysIfPinned(): boolean {
    return false;
  }

  readonly token = new Loose(E.NO_SHAPE);
  release: Release | null = null;

  take(): Uint8Array {
    const copy = this.bytes.slice();
    if (this.lent === 0) this.giveBack();
    return copy;
  }

  giveBack(): void {
    forgetForeign(super.take());
    this.release?.cleanUp();
  }
}

function isTooLarge(env: Env, length: u64): boolean {
  if (length > MOST) env.schedule(errorOf(realm.errorProto, "ERR_BUFFER_TOO_LARGE", "Cannot create a Buffer larger than 0x100000000 bytes"));
  return length > MOST;
}

function lentBlock(env: Env, data: u64, length: u64, finalizer: u64, hint: u64, isShared: boolean): Block {
  const bytes = data === 0n ? 0 : size(length);
  const made = new Lent(foreignBytes(data, bytes), bytes as E.Size, -1);
  made.isShared = isShared;
  made.isForeign = true;
  notePressure(length);
  if (finalizer === 0n) return made;
  const release = (made.release = new Release(env, finalizer, data, hint, !isShared));
  env.whenCollected(made.token, release);
  if (!isShared) env.bind(release);
  return made;
}

/** The bytes stay there. */
function placeOf(v: JS, block: Block): u64 {
  if (block.isDetached) return 0n;
  if (!(block instanceof Lent)) block.settle();
  return wrapU64(u64(addressOf(block.bytes)) + u64(v instanceof BufferView ? v.byteOffset : 0));
}

const stores = new Map<u64, Block>();

/** `result` is a `std::shared_ptr<v8::BackingStore>`. */
export function shareStore(result: u64, block: Block): u64 {
  const store = allocate(local.common, u64(Store.Size));
  poke(store, Letter.Kind, u64(Kind.Store));
  poke(store, Store.Counted, at(local.common, Common.OfStores));
  poke(store, Store.Counts, 0x100000001n);
  poke(store, Store.Data, placeOf(undefined, block));
  poke(store, Store.Box, local.box);
  poke(at(local.common, Common.OfStores), 16, stubAt(local.common, Name.DisposeStore));
  poke(at(local.common, Common.OfStores), 24, stubAt(local.common, Name.DestroyStore));
  block.pins++;
  stores.set(store, block);
  poke(result, 0, at(store, Store.Data));
  poke(result, 8, at(store, Store.Counted));
  return result;
}

export function dropStore(store: u64): void {
  stores.get(store)!.pins--;
  stores.delete(store);
  libc(local.common, C.Free, store);
}

function nodeBuffer(block: Block, holder: BufferObject | E.Realm, offset: E.Size, length: E.Size): TypedArray {
  return E.newView(Elem.U8, E.rootShape(bufferPrototype()), block, holder, offset, length);
}

function newNodeBuffer(length: u64, data: u64, result: u64): Status {
  const block = E.newBlock(E.byteCount(Number(length)));
  const made = nodeBuffer(block, realm, 0, block.byteLength);
  giveWord(data, length === 0n ? 0n : placeOf(made, block));
  return give(result, made);
}

function untransferable(buffer: BufferObject): BufferObject {
  mark(buffer, true);
  return buffer;
}

const isPlainBuffer = (v: JS): boolean => v instanceof BufferObject && !v.block.isShared;

function defineArrayBuffers(): void {
  const maker = (name: string, isShared: boolean): void =>
    define(name, Bar.Gate | Bar.Collecting, (env, length, data, result) => {
      if (result === 0n) return Status.InvalidArg;
      const block = E.attempt<Block | null>(
        () => E.newBlock(E.byteCount(Number(length))),
        () => null,
      );
      if (block === null) return Status.GenericFailure;
      block.isShared = isShared;
      if (data !== 0n) giveWord(data, placeOf(undefined, block));
      return give(result, E.newBuffer(block));
    });
  maker("napi_create_arraybuffer", false);
  maker("node_api_create_sharedarraybuffer", true);
  define("napi_create_external_arraybuffer", Bar.Gate, (env, data, length, finalizer, hint, result) => {
    if (result === 0n) return Status.InvalidArg;
    if (isTooLarge(env, length)) return Status.GenericFailure;
    const block = lentBlock(env, data, length, finalizer, hint, false);
    block.isDetached = data === 0n;
    return give(result, untransferable(E.newBuffer(block)));
  });
  define("node_api_create_external_sharedarraybuffer", Bar.Gate | Bar.Collecting, (env, data, length, finalizer, hint, result) => {
    if (result === 0n) return Status.InvalidArg;
    if (isTooLarge(env, length)) return Status.GenericFailure;
    return give(result, E.newBuffer(lentBlock(env, data, length, finalizer, hint, true)));
  });
  test("napi_is_arraybuffer", Bar.Collecting, isPlainBuffer);
  test("node_api_is_sharedarraybuffer", Bar.Collecting, v => v instanceof BufferObject && v.block.isShared);
  test("napi_is_detached_arraybuffer", Bar.Collecting, v => v instanceof BufferObject && v.block.isDetached);
  define("napi_get_arraybuffer_info", Bar.Collecting, (env, value, data, length) => {
    const v = value === 0n ? undefined : valueOf(value);
    if (!(v instanceof BufferObject)) return Status.InvalidArg;
    if (data !== 0n) giveWord(data, placeOf(v, v.block));
    return giveWord(length, u64(v.byteLength()));
  });
  define("napi_detach_arraybuffer", Bar.Collecting, (env, value) => {
    if (value === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof BufferObject) || v.block.isShared) return Status.ArrayBufferExpected;
    const block = v.block;
    if (block.isDetached) return Status.Ok;
    if (block.isPinned() || block.pins > 0) return Status.DetachableExpected;
    if (block instanceof Lent) block.giveBack();
    else block.take();
    return Status.Ok;
  });
}

function defineNodeBuffers(): void {
  define("napi_create_buffer", Bar.Gate, (env, length, data, result) => (result === 0n ? Status.InvalidArg : newNodeBuffer(length, data, result)), Status.GenericFailure);
  define(
    "napi_create_buffer_copy",
    Bar.Gate,
    (env, length, from, data, result) => {
      if (result === 0n) return Status.InvalidArg;
      newNodeBuffer(length, data, result);
      bytesOf(valueOf(peek(result)), "").set(foreignView(from, size(length)));
      return Status.Ok;
    },
    Status.GenericFailure,
  );
  define(
    "napi_create_external_buffer",
    Bar.Gate,
    (env, length, data, finalizer, hint, result) => {
      if (result === 0n) return Status.InvalidArg;
      if (isTooLarge(env, length)) return Status.GenericFailure;
      const isEmpty = data === 0n || length === 0n;
      const block = isEmpty ? E.newBlock(0) : lentBlock(env, data, length, finalizer, hint, false);
      const made = nodeBuffer(block, untransferable(E.newBuffer(block)), 0, block.byteLength);
      if (isEmpty) block.take();
      if (isEmpty && finalizer !== 0n) env.whenCollected(made, new Finalizer(env, finalizer, data, hint));
      return give(result, made);
    },
    Status.GenericFailure,
  );
  define("node_api_create_buffer_from_arraybuffer", Bar.Gate, (env, value, offset, length, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof BufferObject)) return Status.ArrayBufferExpected;
    if (Number(offset) + Number(length) > v.byteLength()) throw errorOf(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", "The byte offset + length is out of range");
    return give(result, nodeBuffer(v.block, v, size(offset) as E.Size, size(length) as E.Size));
  });
  test("napi_is_buffer", 0, v => v instanceof BufferView);
  define("napi_get_buffer_info", 0, (env, value, data, length) => {
    const v = value === 0n ? undefined : valueOf(value);
    if (!(v instanceof BufferView)) return Status.InvalidArg;
    if (data !== 0n) giveWord(data, placeOf(v, v.block));
    return giveWord(length, u64(bytesOf(v, "").length));
  });
}

function describeView(v: BufferView | BufferObject, data: u64, buffer: u64, offset: u64): Status {
  if (data !== 0n) giveWord(data, placeOf(v, v.block));
  if (buffer !== 0n) give(buffer, v instanceof BufferView ? v.buffer : v);
  return giveWord(offset, u64(v instanceof BufferView ? v.byteOffset : 0));
}

function defineViews(): void {
  define("napi_create_typedarray", Bar.Gate, (env, type, length, value, offset, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof BufferObject)) return Status.ArrayBufferExpected;
    const kind = KINDS.at(low(type));
    return kind === undefined ? Status.InvalidArg : give(result, viewOf(kind, realm.typedShapes[kind], v, Number(offset), Number(length)));
  });
  test("napi_is_typedarray", 0, v => v instanceof TypedArray);
  define("napi_get_typedarray_info", Bar.Collecting, (env, value, type, length, data, buffer, float, rest) => {
    const v = value === 0n ? undefined : valueOf(value);
    if (!(v instanceof BufferView || v instanceof BufferObject) || (type !== 0n && !(v instanceof TypedArray))) return Status.InvalidArg;
    if (type !== 0n && v instanceof TypedArray) poke32(type, 0, KINDS.indexOf(v.kind) >>> 0);
    giveWord(length, u64(v instanceof TypedArray ? v.length : bytesOf(v, "").length));
    return describeView(v, data, buffer, onStack(rest));
  });
  define("napi_create_dataview", Bar.Gate, (env, length, value, offset, result) => {
    if (value === 0n || result === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof BufferObject)) return Status.ArrayBufferExpected;
    if (Number(offset) + Number(length) > v.byteLength()) {
      const message = "byte_offset + byte_length should be less than or equal to the size in bytes of the array passed in";
      throw errorOf(realm.rangeErrorProto, "ERR_NAPI_INVALID_DATAVIEW_ARGS", message);
    }
    return give(result, new DataViewObject(E.rootShape(realm.intrinsic("DataView.prototype")), v, size(offset) as E.Size, size(length) as E.Size));
  });
  test("napi_is_dataview", 0, v => v instanceof DataViewObject);
  define("napi_get_dataview_info", Bar.Collecting, (env, value, length, data, buffer, offset) => {
    if (value === 0n) return Status.InvalidArg;
    const v = valueOf(value);
    if (!(v instanceof BufferView || v instanceof BufferObject)) return Status.ObjectExpected;
    giveWord(length, u64(bytesOf(v, "").length));
    return describeView(v, data, buffer, offset);
  });
}

export function defineBuffers(): void {
  defineArrayBuffers();
  defineNodeBuffers();
  defineViews();
}
