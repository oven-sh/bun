"use dough";
import { transferred } from "../../builtins/array-buffer.ts";
import { DataViewObject } from "../../builtins/data-view.ts";
import * as E from "../../index.ts";
import { Block, JSObject, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { isRingFull, outOfMemory } from "../limits.ts";
import { bytesOf, errorWithCode } from "../system.ts";
import { Queued, ReadableObject, Request, shapes, Source, State } from "./readable.ts";
import { invalidState, Line, typeError } from "./shared.ts";

const DATA_VIEW = -1;

function moved(from: Block): Block {
  if (from.isDetached || from.isPinned()) E.throwType("Cannot transfer an ArrayBuffer that is not detachable");
  return transferred(from, E.byteCount(from.byteLength), -1);
}

function viewOf(kind: int, block: Block, offset: int, length: int): E.BufferView {
  const start = E.byteCount(offset);
  const size = E.byteCount(length);
  if (kind !== DATA_VIEW) return E.newView(kind as E.Elem, realm.typedShapes[kind], block, realm, start, size);
  return new DataViewObject(E.rootShape(realm.intrinsic("DataView.prototype")), E.newBuffer(block), start, size);
}

export function lengthOf(view: E.BufferView): int {
  return bytesOf(view, "").length;
}

function cloned(block: Block, offset: int, length: int): Block {
  return E.blockOf(block.bytes.slice(offset, offset + E.byteCount(length)));
}

export function cloneOf(view: E.BufferView): E.BufferView {
  return E.newBytes(cloned(view.block, view.byteOffset, lengthOf(view)));
}

class Piece {
  constructor(
    readonly block: Block,
    public offset: int,
    public length: int,
  ) {}
}

const enum For {
  Default,
  Byob,
  Nobody,
}

class PullInto {
  filled: int = 0;
  readonly blockLength: int;

  constructor(
    public block: Block,
    readonly offset: int,
    readonly length: int,
    readonly least: int,
    readonly unit: Int<1, 8>,
    readonly kind: int,
    public reader: For,
  ) {
    this.blockLength = block.byteLength;
  }

  view(): E.BufferView {
    return viewOf(this.kind, moved(this.block), this.offset, this.filled);
  }
}

export class ByobRequest extends Loose {
  constructor(
    public controller: ByteController | null,
    public view: E.BufferView | null,
  ) {
    super(shapes.byobRequest);
  }
}

function badView(why: string): never {
  throw errorWithCode(realm.rangeErrorProto, "ERR_INVALID_ARG_VALUE", "The argument 'view' " + why);
}

export class ByteController extends Queued {
  private readonly queue = new Line<Piece>();
  private total: int = 0;
  private readonly pending = new Line<PullInto>();
  private request: ByobRequest | null = null;

  constructor(
    stream: ReadableObject,
    source: Source | null,
    mark: number,
    /** 0 if it does not */
    private readonly allocates: number,
  ) {
    super(shapes.byteController, stream, source, mark);
  }

  queued(): number {
    return this.total;
  }

  isEmpty(): boolean {
    return this.queue.length === 0;
  }

  get hasPending(): boolean {
    return this.pending.length > 0;
  }

  protected shift(): JS {
    const piece = this.queue.shift();
    if (piece === undefined) return undefined;
    this.total -= piece.length;
    return viewOf(E.Elem.U8, piece.block, piece.offset, piece.length);
  }

  protected reset(): void {
    this.invalidate();
    this.pending.clear();
    this.queue.clear();
    this.total = 0;
  }

  private invalidate(): void {
    const request = this.request;
    if (request === null) return;
    request.controller = request.view = this.request = null;
  }

  byobRequest(): ByobRequest | null {
    const first = this.pending.first;
    if (this.request !== null || first === undefined) return this.request;
    const view = viewOf(E.Elem.U8, first.block, first.offset + first.filled, first.length - first.filled);
    return (this.request = new ByobRequest(this, view));
  }

  private drained(): void {
    if (this.total === 0 && this.isClosing) this.finish();
    else this.pullIfNeeded();
  }

  private serve(request: Request): void {
    const view = this.shift();
    this.drained();
    request.chunk(view);
  }

  pullSteps(request: Request): void {
    if (this.total > 0) return this.serve(request);
    if (this.allocates > 0) {
      const block = E.attempt<Block | null>(
        () => E.newBlock(E.byteCount(this.allocates)),
        thrown => (request.error(thrown), null),
      );
      if (block === null) return;
      this.pending.push(new PullInto(block, 0, block.byteLength, 1, 1, E.Elem.U8, For.Default));
    }
    this.stream.reader?.requests.push(request);
    this.pullIfNeeded();
  }

  releaseSteps(): void {
    const first = this.pending.first;
    if (first === undefined) return;
    first.reader = For.Nobody;
    this.pending.keepFirst();
  }

  private failWith(message: string): JSObject {
    const e = typeError(message);
    this.error(e);
    return e;
  }

  close(): void {
    if (!this.isOpen) return;
    if (this.total > 0) return void (this.isClosing = true);
    const first = this.pending.first;
    if (first !== undefined && first.filled % first.unit !== 0) {
      throw this.failWith("Cannot close a ReadableByteStreamController while a BYOB read request is partially filled");
    }
    this.finish();
  }

  private add(block: Block, offset: int, length: int): void {
    if (isRingFull(this.queue.length, 24)) {
      const e = outOfMemory();
      this.error(e);
      throw e;
    }
    this.queue.push(new Piece(block, offset, length));
    this.total += length;
  }

  private addClone(block: Block, offset: int, length: int): void {
    E.attempt(
      () => this.add(cloned(block, offset, length), 0, length),
      thrown => {
        this.error(thrown);
        throw thrown;
      },
    );
  }

  private keepWhatNobodyWaitsFor(first: PullInto): void {
    if (first.filled > 0) this.addClone(first.block, first.offset, first.filled);
    this.pending.shift();
  }

  private commit(into: PullInto): void {
    const view = into.view();
    const request = this.stream.waiting(into.reader === For.Byob) > 0 ? this.stream.reader?.requests.shift() : undefined;
    if (this.stream.state === State.Closed) request?.close(into.reader === For.Byob ? view : undefined);
    else request?.chunk(view);
  }

  /** Whether that is enough */
  private fill(into: PullInto): boolean {
    const most = into.filled + Math.min(this.total, into.length - into.filled);
    const aligned = most - (most % into.unit);
    const isReady = aligned >= into.least;
    for (let left = (isReady ? aligned : most) - into.filled; left > 0;) {
      const piece = this.queue.first;
      if (piece === undefined) break;
      const count = Math.min(left, piece.length);
      const to = into.block.bytes.subarray(into.offset + into.filled);
      to.set(piece.block.bytes.subarray(piece.offset, piece.offset + Math.min(count, to.length)));
      piece.offset += count;
      piece.length -= count;
      if (piece.length === 0) this.queue.shift();
      this.total -= count;
      into.filled += count;
      left -= count;
    }
    return isReady;
  }

  private fillPending(): PullInto[] {
    const filled: PullInto[] = [];
    for (let first = this.pending.first; first !== undefined && this.total > 0 && this.fill(first); first = this.pending.first) {
      this.pending.shift();
      filled.push(first);
    }
    return filled;
  }

  enqueue(chunk: E.BufferView): void {
    if (!this.isOpen) return;
    if (chunk.block.isDetached) throw invalidState("chunk ArrayBuffer is zero-length or detached");
    const offset = chunk.byteOffset;
    const length = lengthOf(chunk);
    const block = moved(chunk.block);
    const first = this.pending.first;
    if (first !== undefined) {
      if (first.block.isDetached) E.throwType("Cannot enqueue after the pending BYOB request's buffer has been detached");
      this.invalidate();
      first.block = moved(first.block);
      if (first.reader === For.Nobody) this.keepWhatNobodyWaitsFor(first);
    }
    while (this.total > 0 && this.stream.waiting(false) > 0) {
      const request = this.stream.reader?.requests.shift();
      if (request !== undefined) this.serve(request);
    }
    if (this.stream.waiting(false) > 0) {
      this.pending.shift();
      this.stream.reader?.requests.shift()?.chunk(viewOf(E.Elem.U8, block, offset, length));
    } else {
      this.add(block, offset, length);
      if (this.stream.reader?.isByob === true) for (const into of this.fillPending()) this.commit(into);
    }
    this.pullIfNeeded();
  }

  /** `least` counts elements. */
  pullInto(view: E.BufferView, least: int, request: Request): void {
    if (isRingFull(this.pending.length, 8)) return request.error(outOfMemory());
    const unit = view instanceof E.TypedArray ? view.size : 1;
    const kind = view instanceof E.TypedArray ? view.kind : DATA_VIEW;
    const offset = view.byteOffset;
    const length = lengthOf(view);
    const block = E.attempt<Block | null>(
      () => moved(view.block),
      thrown => (request.error(thrown), null),
    );
    if (block === null) return;
    const into = new PullInto(block, offset, length, least * unit, unit, kind, For.Byob);
    const isFirst = this.pending.length === 0;
    if (isFirst && this.stream.state === State.Closed) return request.close(viewOf(kind, block, offset, 0));
    if (isFirst && this.total > 0 && this.fill(into)) {
      const filled = into.view();
      this.drained();
      return request.chunk(filled);
    }
    if (isFirst && this.isClosing) {
      return request.error(this.failWith("Cannot read into a view after close has been requested on the ReadableByteStreamController"));
    }
    this.stream.reader?.requests.push(request);
    this.pending.push(into);
    if (isFirst) this.pullIfNeeded();
  }

  private respondedWhenClosed(first: PullInto): void {
    if (first.reader === For.Nobody) this.pending.shift();
    const all: PullInto[] = [];
    for (let n = this.stream.waiting(true); n > 0; n--) {
      const into = this.pending.shift();
      if (into !== undefined) all.push(into);
    }
    for (const into of all) this.commit(into);
  }

  private respondedWhenReadable(first: PullInto, count: int): void {
    first.filled += count;
    if (first.reader === For.Nobody) {
      this.keepWhatNobodyWaitsFor(first);
      for (const into of this.fillPending()) this.commit(into);
      return;
    }
    if (first.filled < first.least) return;
    this.pending.shift();
    const rest = first.filled % first.unit;
    if (rest > 0) this.addClone(first.block, first.offset + first.filled - rest, rest);
    first.filled -= rest;
    const others = this.fillPending();
    this.commit(first);
    for (const into of others) this.commit(into);
  }

  private responded(first: PullInto, from: Block, count: int): void {
    first.block = moved(from);
    this.invalidate();
    if (this.stream.state === State.Closed) this.respondedWhenClosed(first);
    else this.respondedWhenReadable(first, count);
    this.pullIfNeeded();
  }

  respond(count: number): void {
    const first = this.pending.first;
    if (first === undefined) return;
    const isClosed = this.stream.state === State.Closed;
    if (isClosed && count > 0) E.throwType("A closed byte stream's BYOB request can only be responded to with 0 bytes written");
    if (!isClosed && count === 0) E.throwType("A readable byte stream's BYOB request cannot be responded to with 0 bytes written");
    if (count > first.length - first.filled)
      E.throwRange("The number of bytes written exceeds the remaining length of the BYOB request's view");
    this.responded(first, first.block, E.byteCount(count));
  }

  respondWith(view: E.BufferView): void {
    const first = this.pending.first;
    if (first === undefined) return;
    const isClosed = this.stream.state === State.Closed;
    const count = lengthOf(view);
    if (isClosed && count > 0) E.throwType("A closed byte stream's BYOB request can only be responded to with a zero-length view");
    if (!isClosed && count === 0) E.throwType("A readable byte stream's BYOB request cannot be responded to with a zero-length view");
    if (first.offset + first.filled !== view.byteOffset) badView("must match the BYOB request's current write position");
    if (first.blockLength !== view.block.byteLength) badView("must have the same buffer length as the BYOB request");
    if (first.filled + count > first.length) badView("must not exceed the remaining length of the BYOB request");
    this.responded(first, view.block, count);
  }
}
