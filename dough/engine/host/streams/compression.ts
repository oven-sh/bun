"use dough";
"use on demand";
// From runtime/webcore/CompressionStreamCoder.rs and JSCompressionStreamShared.cpp
import { staleBytes } from "dough";
import { Coder, Context, Mode } from "../../../bun/lz/context.ts";
import { Output } from "../../../bun/lz/output.ts";
import { soon, Task } from "../../../bun/net/poller.ts";
import { Abroad, Asking, canBeRepeated, hasFinished, mayStay } from "../../../bun/sys/abroad.ts";
import { Gathering } from "../../../bun/sys/rooms.ts";
import { newContext } from "../../../bun/sys/packing.ts";
import * as E from "../../index.ts";
import { JSObject, JSPromise, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { throwCoded } from "../../web/dom-exception.ts";
import { mayWait } from "../disk-later.ts";
import { copyOf, newUint8Array, quietly, typeErrorWith, utf8 } from "../net/shared.ts";
import { bytesOf, invalidArgument, newError } from "../system.ts";
import { inspectedForMessage } from "../validators.ts";
import { outcomeOf, Strategy, typeError } from "./shared.ts";
import { Transformer, TransformObject } from "./transform.ts";

const NOTHING = new Uint8Array(0);
const FORMATS = ["deflate", "deflate-raw", "gzip", "brotli", "zstd"];
const ENCODERS = [Mode.Deflate, Mode.DeflateRaw, Mode.Gzip, Mode.BrotliEncode, Mode.ZstdCompress];
const DECODERS = [Mode.Inflate, Mode.InflateRaw, Mode.Gunzip, Mode.BrotliDecode, Mode.ZstdDecompress];
const MOST_AT_ONCE = 1 << 20;
const LARGE = 128 * 1024;
/** After a longer chunk, a large one is not likely to follow. */
const WORTH_KEEPING = 16384;
/** One */
const stages: Uint8Array[] = [new Uint8Array(0)];

function takeStage(): Uint8Array {
  stages.unshift(new Uint8Array(0));
  return stages.pop()!;
}

const enum Turns {
  Used,
  Asked,
  Given,
}

function expectSource(chunk: JS): JS {
  if (chunk === null) throwCoded("ERR_STREAM_NULL_VALUES", "May not write null values to stream");
  if (typeof chunk === "string") return newUint8Array(utf8(chunk));
  const block = chunk instanceof E.BufferView ? chunk.block : chunk instanceof E.BufferObject ? chunk.block : null;
  if (block === null || block.isShared) invalidArgument("chunk", "of type BufferSource", chunk);
  return block.isDetached ? E.throwType("Cannot transform a detached buffer") : chunk;
}

class Turn extends Task {
  constructor(
    private readonly of: Compression,
    private readonly stream: TransformObject,
  ) {
    super();
  }

  run(): void {
    quietly(() => this.of.takeTurn(this.stream));
  }
}

class Heard extends Asking {
  constructor(
    private readonly of: Compression,
    private readonly stream: TransformObject,
    abroad: Abroad,
  ) {
    super(abroad);
  }

  heard(): void {
    quietly(() => this.of.takeTurn(this.stream));
  }
}

function settingsFor(mode: Mode, level: i32 | null): Int32Array {
  if (mode < Mode.BrotliDecode) return new Int32Array([0, 15, 1, level ?? -1, 2, 8, 3, 0]);
  return level === null ? new Int32Array(0) : new Int32Array([mode === Mode.ZstdCompress ? 100 : 1, level]);
}

export class Compression extends Transformer {
  /** What is left of a chunk that makes more than one */
  private rest: Uint8Array = new Uint8Array(0);
  private read: usize = 0;
  private used: usize = 0;
  private most: int = 0;
  private isLast = false;
  private waiting: JSPromise | null = null;
  /** Others get a turn before each step. */
  private isLarge = false;
  private gathered = new Output();
  private turn = Turns.Used;
  /** As long as another thread could start anew: all that has been read, and how much has been written */
  private past: Gathering | null = new Gathering();
  private seen: int = 0;
  private abroad: Abroad | null = null;
  private hasLostPlace = false;

  constructor(
    private readonly context: Context,
    private readonly mode: Mode,
    private readonly mark: int,
    private readonly level: i32 | null,
  ) {
    super();
  }

  private get coder(): Coder {
    return this.abroad ?? this.context;
  }

  private get how(): int {
    return this.isLast ? this.context.lastFlush : 0;
  }

  private failure(): JSObject {
    const { message, code } = this.coder, isEncoder = this.context.isEncoder;
    if (message === "unexpected end of file" || message === "Missing dictionary") return typeError(message);
    if (this.mode < Mode.BrotliDecode) return typeError(isEncoder ? "deflate failed" : "inflate failed");
    if (this.mode !== Mode.BrotliDecode)
      return typeError((this.mode === Mode.BrotliEncode ? "brotli" : "zstd") + (isEncoder ? " encode" : " decode") + " failed");
    const error = typeError("brotli decode failed");
    const cause = newError(code.slice(4));
    error.append("code", code, P.All);
    cause.append("code", code, P.All);
    error.append("cause", cause, P.All);
    return error;
  }

  /** What there is room for. `used` says how far it has come. */
  private step(input: Uint8Array): Uint8Array {
    const room = Math.min(this.most, MOST_AT_ONCE);
    const first = this.fill(input, room);
    this.used = this.coder.read;
    if (first === this.most && first === stages[0].length) return takeStage();
    if (first < room || room === this.most || this.abroad !== null) return copyOf(stages[0].subarray(0, first));
    const all = new Output();
    for (
      let made = first;
      all.append(stages[0].subarray(0, made)), made === room && all.length + room <= this.most;
      this.used += this.context.read
    ) {
      made = this.fill(input.subarray(this.used), room);
    }
    if (this.context.written === room) this.most = all.length;
    return copyOf(all.bytes.subarray(0, all.length));
  }

  private fill(input: Uint8Array, room: int): usize {
    const context = this.coder;
    if (stages[0].length < room) stages[0] = staleBytes(room);
    if (!context.proceed(input, stages[0].subarray(0, room), this.how)) throw this.failure();
    if (context.read > WORTH_KEEPING) this.past = null;
    this.past?.append(input.subarray(0, context.read));
    this.seen += context.written;
    if (!canBeRepeated(this.context.isEncoder, this.past?.length ?? 0, this.seen)) this.past = null;
    if (context.written < room && context.leavesJunk(input, this.isLast)) {
      if (this.mode === Mode.Gunzip) throw typeError("inflate failed");
      throw typeErrorWith("ERR_TRAILING_JUNK_AFTER_STREAM_END", "Trailing junk found after the end of the compressed stream");
    }
    return context.written;
  }

  /** Whether there may be more */
  private pass(made: Own<Uint8Array>, isFull: boolean, stream: TransformObject): boolean {
    if (made.length > 0) stream.enqueue(newUint8Array(made));
    if (!this.isLast || isFull) return isFull;
    this.coder.free();
    hasFinished(this.context);
    return false;
  }

  /** Whether the chunk is done */
  private goOn(stream: TransformObject): boolean {
    while (!stream.isHeld) {
      if (this.isLarge && this.turn !== Turns.Given) return this.askForTurn(stream);
      this.turn = Turns.Used;
      if (!(this.isLarge ? this.passPart(stream) : this.passRest(stream))) return true;
    }
    return false;
  }

  private passRest(stream: TransformObject): boolean {
    const made = this.step(this.rest.subarray(this.read));
    this.read += this.used;
    const isFull = made.length === this.most;
    return this.pass(made, isFull, stream);
  }

  private nextPart(): View<Uint8Array> {
    this.most = Math.max(this.mark, this.rest.length) - this.gathered.length;
    return this.rest.subarray(this.read, this.read + LARGE);
  }

  private passPart(stream: TransformObject): boolean {
    const end = Math.min(this.read + LARGE, this.rest.length);
    const made = this.step(this.nextPart());
    this.read += this.used;
    const isFull = made.length === this.most;
    const goesOn = !isFull && (end < this.rest.length || (this.abroad !== null && made.length === MOST_AT_ONCE));
    if (!goesOn && this.gathered.length === 0) return this.pass(made, isFull, stream);
    this.gathered.append(made);
    if (goesOn) return true;
    const all = copyOf(this.gathered.bytes.subarray(0, this.gathered.length));
    this.gathered = new Output();
    return this.pass(all, isFull, stream);
  }

  private askForTurn(stream: TransformObject): false {
    if (this.turn !== Turns.Used) return false;
    const abroad = this.abroad, part = this.nextPart();
    if (abroad === null || abroad.isReady(part.length, this.how)) soon(new Turn(this, stream));
    else abroad.ask(part, Math.min(this.most, MOST_AT_ONCE), 0, this.how, new Heard(this, stream, abroad));
    this.turn = Turns.Asked;
    return false;
  }

  takeTurn(stream: TransformObject): void {
    this.turn = Turns.Given;
    if (stream.output.isOpen) this.resume(stream);
    else this.abandon();
  }

  private leave(past: Gathering): void {
    const abroad = (this.abroad = Abroad.of(this.mode, settingsFor(this.mode, this.level), past, this.seen));
    if (abroad === null) return;
    abroad.putsAside = false;
    this.context.free();
  }

  private start(chunk: JS, stream: TransformObject): JS {
    if (this.hasLostPlace && !stream.output.isOpen) stream.enqueue(undefined);
    const input = chunk === undefined ? NOTHING.subarray(0) : bytesOf(chunk, "");
    if (input.length === 0 && !this.isLast && (!this.context.isEncoder || this.abroad !== null)) return undefined;
    this.most = Math.max(this.mark, input.length);
    const past = this.past;
    if (input.length > LARGE && past !== null && !(mayWait() && mayStay(this.context))) this.leave(past);
    if (input.length > LARGE) this.past = null;
    this.isLarge = input.length > LARGE || this.abroad !== null;
    this.read = 0;
    if (this.isLarge) {
      this.rest = copyOf(input);
      this.askForTurn(stream);
      return (this.waiting = E.newPromise());
    }
    const made = this.step(input);
    const isFull = made.length === this.most;
    if (isFull) this.rest = copyOf(input.subarray(this.used));
    return !this.pass(made, isFull, stream) || this.goOn(stream) ? undefined : (this.waiting = E.newPromise());
  }

  transform(chunk: JS, stream: TransformObject): JSPromise | null {
    return outcomeOf(() => this.start(expectSource(chunk), stream));
  }

  flush(stream: TransformObject): JSPromise | null {
    this.isLast = true;
    return outcomeOf(() => this.start(undefined, stream));
  }

  resume(stream: TransformObject): void {
    if (this.waiting === null) return;
    E.attempt(
      () => void (this.goOn(stream) && this.abandon(true)),
      thrown => {
        this.waiting?.reject(thrown);
        this.waiting = null;
      },
    );
  }

  abandon(isDone: boolean = false): boolean {
    const waiting = this.waiting;
    this.waiting = null;
    this.rest = new Uint8Array(0);
    this.gathered = new Output();
    waiting?.fulfill(undefined);
    this.hasLostPlace ||= waiting !== null && !isDone;
    return waiting !== null;
  }
}

export function newCompression(isEncoder: boolean, format: JS, options: JS): Compression {
  const name = E.toStr(format);
  const index = FORMATS.indexOf(name);
  if (index < 0) {
    throw typeErrorWith(
      "ERR_INVALID_ARG_VALUE",
      "The argument 'format' must be one of: " + FORMATS.join(", ") + ". Received " + inspectedForMessage(format),
    );
  }
  const mark = Strategy.of(options).markOr(65536);
  const given = isEncoder && options instanceof JSObject ? options.getProp("level") : undefined;
  const level = given === undefined ? -1 : E.toNumber(given);
  const least = name === "zstd" ? 1 : 0,
    most = name === "zstd" ? 22 : name === "brotli" ? 11 : 9;
  if (given !== undefined && !(level >= least && level <= most && Number.isInteger(level))) {
    E.throwRange("The compression level must be an integer between " + least + " and " + most + " for " + name);
  }
  const mode = isEncoder ? ENCODERS[index] : DECODERS[index];
  const context = newContext(mode), chosen = given === undefined ? null : level | 0, settings = settingsFor(mode, chosen);
  context.init(NOTHING);
  for (let i = 0; i < settings.length; i += 2) context.set(settings[i] >>> 0, settings[i + 1]);
  context.start();
  return new Compression(context, mode, Math.trunc(Math.min(Math.max(mark, 1), E.MAX_BYTE_LENGTH)) as int, chosen);
}
