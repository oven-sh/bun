"use dough";
// All of a stream
import { EMPTY, Filling, Narrow, unitsOf, utf8Length } from "dough";
import { Queue } from "../../../bun/net/queue.ts";
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { expectText, isListFull, outOfMemory } from "../limits.ts";
import { blobFrom, textOf } from "../net/blob.ts";
import { consumeNative } from "../net/response.ts";
import { formOfInput } from "../net/form.ts";
import { isBinary, joined, newUint8Array } from "../net/shared.ts";
import { parseDecodedJSON, parseJSON } from "../../builtins/json-quick.ts";
import { bytesOf, expose } from "../system.ts";
import { addTo, DirectSource, Target } from "./direct.ts";
import { Queued, ReadableObject, Reader, Request, shapes, State } from "./readable.ts";
import { fulfilled, handled, invalidState, promiseFrom, rejected } from "./shared.ts";
import { net } from "../net/index.ts";
import { binding } from "../builtins.ts";

export const enum Into {
  Text,
  JSON,
  ArrayBuffer,
  Bytes,
  Blob,
  FormData,
  Array,
}

const NO_TEXT = "Expected text, ArrayBuffer or ArrayBufferView";

function join(chunks: JS[], complaint: string): Uint8Array {
  let size = 0;
  let hasText = false;
  for (const c of chunks) {
    hasText ||= typeof c === "string";
    const isGone = (c instanceof E.BufferView || c instanceof E.BufferObject) && c.block.isDetached;
    if (isGone && complaint !== NO_TEXT && chunks.length > 1) throw invalidState("Cannot validate on a detached buffer");
    size += typeof c === "string" ? utf8Length(c) : isBinary(c) ? bytesOf(c, "").length : E.throwType(complaint);
  }
  if (complaint === NO_TEXT) expectText(size);
  else if (hasText && (isListFull(chunks.length - 1, 16) || size > 2147483647)) throw outOfMemory();
  const all = new Filling(E.byteCount(size));
  for (const c of chunks) {
    if (typeof c === "string") all.addText(c);
    else all.add(bytesOf(c, "").subarray(0, all.room));
  }
  return all.take();
}

function withoutMark(s: string): string {
  return s.length > 0 && s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

function ropeOf(run: string[]): string {
  const length = run.reduce<int>((sum, part) => sum + part.length, 0);
  expectText(length);
  if (length > 2147483635 && !run.every(part => unitsOf(part) instanceof Narrow)) throw outOfMemory();
  return joined(run, "");
}

function text(chunks: JS[]): string {
  if (chunks.length === 1 && isBinary(chunks[0])) {
    expectText(bytesOf(chunks[0], "").length);
    return textOf(bytesOf(chunks[0], ""));
  }
  const merged: JS[] = [];
  let run: string[] = [];
  for (const c of chunks) {
    if (typeof c === "string") {
      run.push(c);
      continue;
    }
    if (run.length > 0) merged.push(ropeOf(run));
    if (isListFull(merged.length, 8)) throw outOfMemory();
    merged.push(c);
    run = [];
  }
  const last = withoutMark(ropeOf(run));
  if (merged.length === 0) return withoutMark(last);
  merged.push(last);
  return textOf(join(merged, NO_TEXT));
}

function bytesAs(bytes: Own<Uint8Array>, into: Into): JS {
  return into === Into.Bytes ? newUint8Array(bytes) : E.newBuffer(E.blockOf(bytes));
}

function convert(chunks: JS[], into: Into, boundary: JS): JS {
  if (into === Into.Text) return text(chunks);
  if (into === Into.JSON) return chunks.some(isBinary) ? parseDecodedJSON(text(chunks)) : parseJSON(text(chunks));
  if (into === Into.Array) return E.arrayOf(chunks);
  if (into >= Into.Blob) net(binding());
  if (into === Into.Blob) return blobFrom(E.arrayOf(chunks), true);
  if (into === Into.FormData) return formOfInput(blobFrom(E.arrayOf(chunks), true), boundary);
  const isOneString = chunks.length === 1 && typeof chunks[0] === "string";
  return bytesAs(join(chunks, "Expected an ArrayBuffer, ArrayBufferView, or string chunk"), isOneString ? Into.Bytes : into);
}

class Arrival extends E.Reaction {
  constructor(private readonly of: Gathering) {
    super();
  }

  settled(value: JS, isRejected: boolean): void {
    this.of.proceed();
  }
}

class Gathering extends Request {
  readonly promise: JSPromise = E.newPromise();
  private chunks: JS[] = [];
  private readonly arrival: E.Reaction = E.inThisContext(new Arrival(this));

  constructor(
    private readonly stream: ReadableObject,
    private readonly reader: Reader,
    private readonly into: Into,
    private readonly boundary: JS,
    /** No script has seen the chunks. */
    private readonly areUnseen: boolean,
  ) {
    super();
  }

  chunk(value: JS): void {
    this.chunks.push(value);
    E.enqueue(this.arrival, undefined, false);
  }

  close(value: JS): void {
    E.enqueue(this.arrival, undefined, false);
  }

  error(reason: JS): void {
    E.enqueue(this.arrival, undefined, false);
  }

  private step(): void {
    const stream = this.stream;
    for (let c = stream.controller; c instanceof Queued && !c.isEmpty();) {
      const more: JS[] = [];
      c.drainInto(more);
      if (this.chunks.length + more.length > E.MAX_LIST_LENGTH) E.throwRange("Out of memory");
      for (const chunk of more) this.chunks.push(chunk);
    }
    if (stream.state === State.Readable) return stream.read(this);
    this.reader.release();
    if (stream.state === State.Errored) throw stream.error;
    const chunks = this.chunks.splice(0);
    const isReady = this.areUnseen && this.into === Into.Bytes && chunks.length === 1;
    this.promise.resolve(isReady ? chunks[0] : convert(chunks, this.into, this.boundary));
  }

  proceed(): void {
    E.attempt(
      () => this.step(),
      thrown => {
        this.chunks = [];
        this.reader.release();
        this.promise.reject(thrown);
      },
    );
  }
}

/** What a direct source writes to, if all of it is wanted */
class Collecting extends Target {
  readonly promise: JSPromise = E.newPromise();
  private chunks: JS[] = [];
  private readonly buffer = new Queue();
  private source: DirectSource | null;
  private isInside = false;
  private toEndWith: JS | Empty = EMPTY;
  private endsBadly = false;
  /** The characters since the last bytes, and how many parts there are before them */
  private tail: int = 0;
  private pieces: int = 0;

  constructor(
    stream: ReadableObject,
    source: DirectSource,
    private readonly into: Into,
    private readonly boundary: JS,
  ) {
    super(shapes.bare, stream);
    this.source = source;
    if (this.takesBytes) expose(this, "start", 0, () => undefined);
    expose(this, "write", 1, (self, args) => this.write(args.at(0)));
    expose(this, "end", 0, () => this.end());
    expose(this, "close", 1, (self, args) => void this.finish(args.at(0), E.toBoolean(args.at(0))));
    expose(this, "flush", 0, () => (this.takesBytes && !this.hasEnded ? 0 : undefined));
    if (!this.takesBytes) expose(this, "error", 1, (self, args) => void this.error(args.at(0)));
  }

  private get takesBytes(): boolean {
    return this.into === Into.Bytes || this.into === Into.ArrayBuffer;
  }

  private get hasEnded(): boolean {
    return this.source === null || this.toEndWith !== EMPTY;
  }

  private count(chunk: JS): void {
    if (typeof chunk === "string") {
      expectText(this.tail + chunk.length);
      return void (this.tail += chunk.length);
    }
    const more = this.tail > 0 ? 2 : 1;
    if (isListFull(this.pieces + more - 1, 8)) throw outOfMemory();
    this.pieces += more;
    this.tail = 0;
  }

  write(chunk: JS): JS {
    if (this.takesBytes && chunk instanceof E.StringObject) return this.write(E.toStr(chunk));
    if (this.hasEnded) return this.takesBytes ? undefined : 0;
    if (this.takesBytes) return addTo(this.buffer, chunk);
    if (this.chunks.length >= E.MAX_LIST_LENGTH) E.throwRange("Out of memory");
    if (this.into <= Into.JSON && typeof chunk !== "string" && !isBinary(chunk)) E.throwType(NO_TEXT);
    if (this.into <= Into.JSON) this.count(chunk);
    this.chunks.push(chunk);
    if (typeof chunk === "string") return chunk.length;
    const size = E.getV(chunk, "byteLength");
    return E.toBoolean(size) || this.into <= Into.JSON ? size : E.getV(chunk, "length");
  }

  end(): JS {
    return void this.finish(undefined, false);
  }

  error(reason: JS): void {
    this.finish(reason, true);
  }

  cancelSteps(reason: JS): JSPromise {
    return this.source?.cancel(this.stream, reason) ?? fulfilled();
  }

  private fail(reason: JS, staysHeld: boolean = false): void {
    this.stream.isHeld = staysHeld;
    this.stream.fail(reason);
    if (this.promise.state === E.State.Pending) this.promise.reject(reason);
  }

  private succeed(): void {
    this.promise.resolve(
      this.takesBytes ? bytesAs(this.buffer.take(), this.into) : convert(this.chunks.splice(0), this.into, this.boundary),
    );
    this.stream.isHeld = false;
    this.stream.close();
  }

  private finish(reason: JS, hasFailed: boolean, tellsFirst = this.takesBytes): void {
    const source = this.source;
    if (source === null || this.toEndWith !== EMPTY) return;
    if (this.isInside) {
      this.endsBadly = hasFailed;
      return void (this.toEndWith = reason);
    }
    this.source = null;
    if (tellsFirst) source.closed(reason);
    if (hasFailed) this.fail(reason, !this.takesBytes);
    else
      E.attempt(
        () => this.succeed(),
        thrown => this.fail(thrown),
      );
    this.chunks = [];
    this.buffer.clear();
    if (!tellsFirst) source.closed(reason);
  }

  private finishLater(reason: JS, hasFailed: boolean): void {
    E.attempt(
      () => this.finish(reason, hasFailed, !hasFailed),
      thrown => (this.promise.state === E.State.Pending ? this.fail(thrown) : E.host.report(thrown)),
    );
  }

  run(source: DirectSource): void {
    this.isInside = true;
    const result = E.attempt<JS>(
      () => source.pull(this),
      thrown => {
        this.toEndWith = thrown;
        return void (this.endsBadly = true);
      },
    );
    this.isInside = false;
    const reason = this.toEndWith;
    this.toEndWith = EMPTY;
    if (reason !== EMPTY) this.finishLater(reason, this.endsBadly);
    if (!(result instanceof JSPromise)) return;
    result.whenSettled(
      () => this.finishLater(undefined, false),
      reason => this.finishLater(reason, true),
    );
  }
}

/** If the chunks are all there and make no bytes, it throws. */
export function consumeOrThrow(stream: ReadableObject, into: Into, boundary: JS): JS {
  const isFresh = !stream.isUnusable && stream.dormant === null && (into === Into.Bytes || into === Into.ArrayBuffer);
  const result = consume(stream, into, boundary);
  if (!isFresh || stream.state !== State.Closed || !(result instanceof JSPromise) || result.state !== E.State.Rejected) return result;
  throw handled(result).value;
}

function heldUntil(stream: ReadableObject, promise: JS): JS {
  stream.isConsumed = false;
  if (!(promise instanceof JSPromise) || promise.state !== E.State.Pending) return promise;
  stream.isHeld = true;
  promise.observe(
    () => void (stream.isHeld = false),
    () => void (stream.isHeld = false),
  );
  return promise;
}

export function consume(stream: ReadableObject, into: Into, boundary: JS = undefined): JS {
  if (stream.isConsumed || (stream.isDisturbed && !stream.isLocked)) return rejected(invalidState("ReadableStream has already been used"));
  if (stream.isLocked) return rejected(invalidState("ReadableStream is locked"));
  if (stream.origin !== null && into < Into.FormData) return heldUntil(stream, consumeNative(stream, into));
  const source = stream.dormant;
  if (source instanceof DirectSource) {
    const collecting = new Collecting(stream, source, into, boundary);
    stream.dormant = null;
    stream.controller = collecting;
    stream.isDisturbed = stream.isHeld = true;
    collecting.run(source);
    return collecting.promise;
  }
  if (stream.state === State.Errored) {
    stream.isDisturbed = stream.isHeld = true;
    return rejected(stream.error);
  }
  const areUnseen = source !== null && into !== Into.Array && stream.supply?.wantAll() === true;
  return promiseFrom(() => {
    const gathering = new Gathering(stream, stream.lock(), into, boundary, areUnseen);
    stream.isDisturbed = true;
    gathering.proceed();
    return gathering.promise;
  });
}
