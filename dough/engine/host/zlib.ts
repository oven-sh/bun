"use dough";
// From runtime/node/node_zlib_binding.rs, and JSZlib in runtime/api/BunObject.rs
import { hasRoomFor, i64, load32, offsetWithin, store32 } from "dough";
import { crc32 } from "../../bun/hash/checksums.ts";
import { Coder, Context, Mode } from "../../bun/lz/context.ts";
import { loop, soon } from "../../bun/net/poller.ts";
import { Abroad, Asking, canBeRepeated, hasFinished, mayStay, MOST_AHEAD } from "../../bun/sys/abroad.ts";
import { errand, leaveSpent, Op, takeBytes } from "../../bun/sys/errands.ts";
import type { Errand } from "../../bun/sys/errands.ts";
import { newContext } from "../../bun/sys/packing.ts";
import { Client, compute, runElsewhere } from "../../bun/sys/pool.ts";
import { Gathering, leave } from "../../bun/sys/rooms.ts";
import { ZlibContext } from "../../bun/zlib/context.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose, P, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { Pages } from "../wasm/store.ts";
import { hand, mayWait, PutOff } from "./disk-later.ts";
import { copyOf, Handler, isBinary, isOurs, Native, newNodeBuffer, typeErrorWith, withBytes } from "./net/shared.ts";
import { bytesOf, callback, errorWithCode, expose, integer, invalidArgument, newError } from "./system.ts";
import { exposeZipping } from "./zipping.ts";

const NOTHING = new Uint8Array(0);
const UNUSED = new Uint8Array(64);
const QUICK_OUTPUT = 32768;
const LONG_OUTPUT = 64 << 20;
const MOST_SETTINGS = 32;

function outOfRange(message: string): JSObject {
  return errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", message);
}

function report(thrown: JS): JS {
  return void E.host.report(thrown);
}

function expectWords(v: JS, name: string): E.TypedArray {
  return v instanceof E.TypedArray && v.kind === E.Elem.U32 ? v : invalidArgument(name, "of type Uint32Array", v);
}

function sizeIn(v: JS): int {
  return typeof v === "number" && v > 0 ? ((0 + Math.trunc(Math.min(v, 2 ** 52))) as int) : 0;
}

function blockIn(v: JS): E.Block | null {
  return v instanceof E.BufferView ? v.block : v instanceof E.BufferObject ? v.block : null;
}

function addPins(block: E.Block | null, more: i32): void {
  if (block !== null) block.pins += more;
}

function mayShrink(v: JS): boolean {
  const block = blockIn(v);
  return block !== null && block.isResizable && !block.isShared;
}

function mayMove(v: JS): boolean {
  const block = blockIn(v);
  return mayShrink(v) || (block instanceof Pages && !block.isShared);
}

class Finishing extends Client {
  constructor(
    private readonly handle: Handle,
    private readonly all: Handler | null,
    private readonly output: JS,
    private readonly read: int,
  ) {
    super();
  }

  run(): void {
    if (this.errand !== null) return super.run();
    this.handle.finish(this.all, this.output, this.read);
  }

  dropped(): void {
    super.dropped();
    this.handle.becomeIdle();
  }

  done(e: Own<Errand>): void {
    const read = e.result;
    leaveSpent(e);
    this.handle.finish(this.all, read < 0 ? undefined : newNodeBuffer(takeBytes(e)), read);
  }
}

class Packing extends PutOff {
  constructor(
    private readonly handle: Handle,
    private readonly all: Handler,
    private readonly input: JS,
    private readonly most: int,
  ) {
    super();
  }

  catchUp(isForHere: boolean): void {
    this.handle.catchUp(this.all, this.input, this.most, isForHere);
  }

  dropped(): void {
    super.dropped();
    this.handle.becomeIdle();
  }
}

class Deciding extends PutOff {
  constructor(private readonly handle: Handle) {
    super();
  }

  catchUp(isForHere: boolean): void {
    this.handle.decide(isForHere);
  }

  dropped(): void {
    super.dropped();
    this.handle.becomeIdle();
  }
}

class Heard extends Asking {
  constructor(
    private readonly handle: Handle,
    abroad: Abroad,
  ) {
    super(abroad);
  }

  heard(): void {
    E.attempt<void>(
      () => this.handle.goOn(),
      thrown => E.host.report(thrown),
    );
  }

  dropped(): void {
    this.handle.becomeIdle();
  }
}

class Handle extends Loose {
  onError: Handler | null = null;
  private onWritten: Handler | null = null;
  private state: E.TypedArray | null = null;
  private isBusy = false;
  private isClosed = false;
  private closesLater = false;
  private hasBegun = false;
  private hasFailed = false;
  private dictionary: Uint8Array = new Uint8Array(0);
  pledged: int = -1;
  private abroad: Abroad | null = null;
  /** As long as another thread could start anew: all that has been read, and how much has been written */
  private past: Gathering | null = null;
  private seen: int = 0;
  /** So much of it is yet to be shown to `context`. */
  private owed: int = 0;
  /** How much has been written without a pause */
  private unbroken: int = 0;
  /** The write that is under way */
  private input: JS = null;
  private out: JS = null;
  private from: int = 0;
  private end: int = 0;
  private at: int = 0;
  private room: int = 0;
  private next: int = 0;
  private flush: int = 0;
  private roomLeft: int = 0;
  private inputLeft: int = 0;
  private pinnedInput: E.Block | null = null;
  private pinnedOutput: E.Block | null = null;
  /** For another thread to do the same */
  private readonly settings: Inline<Int32Array, 64> = new Int32Array(64);
  private settingCount: int = 0;
  private readonly afterWrite: Finishing = new Finishing(this, null, undefined, 0);
  readonly context: Context;

  constructor(
    shape: E.Shape,
    readonly mode: Mode,
  ) {
    super(shape);
    this.context = newContext(mode);
  }

  expectIdle(): void {
    if (!this.isBusy && !this.isClosed && !this.closesLater) return;
    throw errorWithCode(
      realm.errorProto,
      "ERR_INVALID_STATE",
      this.isClosed ? "zlib binding closed" : this.isBusy ? "Write already in progress" : "Pending close",
    );
  }

  /** Whether the dictionary is one */
  init(state: JS, stateName: string, written: JS, writtenName: string, dictionary: JS): boolean {
    this.expectIdle();
    const words = expectWords(state, stateName);
    if (words.length < 2) throw typeErrorWith("ERR_INVALID_ARG_VALUE", stateName + " must be a Uint32Array with at least 2 elements");
    const onWritten = new Handler(callback(written, writtenName));
    if (dictionary !== undefined && !isBinary(dictionary))
      invalidArgument("dictionary", "of type Buffer, TypedArray, or DataView", dictionary);
    const size = dictionary === undefined ? 0 : bytesOf(dictionary, "dictionary").length;
    if (size > 0xffffffff)
      throw outOfRange('The value of "dictionary.byteLength" is out of range. It must be <= 4294967295. Received ' + size);
    this.state = words;
    this.onWritten = onWritten;
    this.hasBegun = false;
    this.dictionary = new Uint8Array(0);
    this.pledged = -1;
    this.settingCount = 0;
    this.startAnew();
    if (dictionary === undefined) return this.context.init(NOTHING);
    if (!this.context.init(bytesOf(dictionary, "dictionary"))) return false;
    this.dictionary = copyOf(bytesOf(dictionary, "dictionary"));
    return true;
  }

  private startAnew(): void {
    this.abroad?.free();
    this.abroad = null;
    this.forgetPast();
    this.past = new Gathering();
    this.seen = this.unbroken = this.owed = 0;
    hasFinished(this.context);
  }

  private forgetPast(): void {
    const past = this.past;
    if (past !== null) leave(past.take());
    this.past = null;
  }

  private payUp(): boolean {
    const { past, owed, context } = this;
    if (past === null || owed === 0) return true;
    const end = past.length, all = past.take();
    this.past = null;
    this.owed = 0;
    context.mayPutAside(owed, 0);
    const isWell = context.proceed(all.subarray(end - owed, end), UNUSED, 0);
    leave(all);
    return isWell && ((context.read === owed && context.written === 0) || context.lacksMemory());
  }

  private get coder(): Coder {
    return this.abroad ?? this.context;
  }

  choose(key: u32, value: i32): boolean {
    if (this.settingCount < MOST_SETTINGS) {
      this.settings[2 * this.settingCount] = key | 0;
      this.settings[2 * this.settingCount + 1] = value;
    }
    this.settingCount++;
    return this.context.set(key, value);
  }

  /** Those that are not -1 */
  setAll(values: E.TypedArray): boolean {
    const bytes = values.bytes();
    for (let at = 0; at + 4 <= bytes.length; at += 4)
      if (load32(bytes, at) !== 0xffffffff && !this.choose(at >>> 2, load32(bytes, at) | 0)) return false;
    return this.context.start();
  }

  close(): void {
    this.closesLater = this.isBusy;
    if (this.isBusy) return;
    this.isClosed = true;
    this.onWritten = this.state = null;
    this.dictionary = new Uint8Array(0);
    this.startAnew();
    this.context.free();
  }

  emitError(of: Coder = this.coder): void {
    const { message, errno, code } = of;
    this.onError?.call(this, message, errno, code, 3, report);
    if (this.closesLater) this.close();
  }

  /** What is too much for the state to hold */
  private publish(): JS {
    const bytes = this.state?.bytes();
    if (bytes === undefined || bytes.length < 8) return undefined;
    const counted = Math.min(this.inputLeft, 0xffffffff);
    store32(bytes, 0, this.roomLeft);
    store32(bytes, 4, counted);
    return counted < this.inputLeft ? this.inputLeft - counted : undefined;
  }

  private source(): View<Uint8Array> {
    return this.input === null ? NOTHING.subarray(0) : bytesOf(this.input, "in").subarray(this.from, this.end);
  }

  private target(): View<Uint8Array> {
    return bytesOf(this.out, "out").subarray(this.at, this.at + this.room);
  }

  private work(mayPutAside: boolean = false): void {
    const coder = this.coder;
    try {
      const isUp = this.payUp();
      if (mayPutAside) this.context.mayPutAside(this.end - this.from, this.flush);
      this.hasFailed = !isUp || !coder.proceed(this.source(), this.target(), this.flush);
    } catch {
      this.hasFailed = !coder.lacksMemory();
    }
    this.roomLeft = this.room - coder.written;
    this.inputLeft = this.end - this.from - coder.read;
  }

  private take(args: Args, isSync: boolean): void {
    const flush = sizeIn(args.at(0)),
      input = args.at(1),
      out = args.at(4);
    if (args.at(0) === undefined) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "flush value is required");
    if (flush > this.context.mostFlush) throw typeErrorWith("ERR_INVALID_ARG_VALUE", "Invalid flush value");
    if (input !== null && !isBinary(input))
      throw typeErrorWith("ERR_INVALID_ARG_TYPE", 'The "in" argument must be a TypedArray or DataView');
    if (!isSync && mayShrink(input)) {
      throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "in" argument must not be backed by a resizable ArrayBuffer');
    }
    const from = input === null ? 0 : sizeIn(args.at(2)),
      end = input === null ? 0 : from + sizeIn(args.at(3));
    const size = input === null ? 0 : bytesOf(input, "in").length;
    if (end > size) throw outOfRange("in_off + in_len (" + end + ") exceeds input buffer length (" + size + ")");
    if (!isBinary(out)) throw typeErrorWith("ERR_INVALID_ARG_TYPE", 'The "out" argument must be a TypedArray or DataView');
    const at = sizeIn(args.at(5)),
      room = sizeIn(args.at(6));
    if (room > 0xffffffff) throw outOfRange("out_len must be <= 4294967295");
    const all = bytesOf(out, "out").length;
    if (at + room > all) throw outOfRange("out_off + out_len (" + (at + room) + ") exceeds output buffer length (" + all + ")");
    if (!isSync && mayMove(out)) {
      throw typeErrorWith(
        "ERR_INVALID_ARG_VALUE",
        'The "out" argument must not be backed by a resizable ArrayBuffer or a WebAssembly.Memory',
      );
    }
    const source = input === null ? NOTHING.subarray(0) : bytesOf(input, "in").subarray(from, end);
    const target = bytesOf(out, "out").subarray(at, at + room);
    if (end > from && room > 0 && (offsetWithin(source, target.subarray(0, 1)) >= 0 || offsetWithin(target, source.subarray(0, 1)) >= 0)) {
      throw typeErrorWith("ERR_INVALID_ARG_VALUE", 'The "in" and "out" ranges must not overlap');
    }
    this.expectIdle();
    this.hasBegun = true;
    this.input = input;
    this.out = out;
    this.from = from;
    this.end = end;
    this.at = at;
    this.room = room;
    this.flush = flush;
  }

  private get mayMove(): boolean {
    return this.settingCount <= MOST_SETTINGS && this.room > 0 && this.room <= MOST_AHEAD && (this.context.isEncoder || this.flush <= this.context.lastFlush);
  }

  /** One copy is enough. zlib writes its header at once. */
  private onlyKeep(past: Gathering): true {
    const context = this.context, written = context instanceof ZlibContext && context.work(NOTHING, this.target(), 0) ? context.written : 0;
    past.append(this.source());
    this.owed += this.end - this.from;
    this.seen += written;
    this.roomLeft = this.room - written;
    this.inputLeft = this.unbroken = 0;
    this.hasFailed = false;
    return true;
  }

  /** Whether it has been done, as it is not worth another thread */
  private workBriefly(past: Gathering): boolean {
    const { context, room, flush } = this, length = this.end - this.from;
    const fits = flush === 0 && length > 0 && length <= context.roomAsideAfter(this.owed);
    if (fits && room > 32 && this.pledged < 0 && canBeRepeated(true, past.length + length, 0)) return this.onlyKeep(past);
    const copies = this.owed > 0 ? fits : context.onlyCopies(length, room, flush);
    const isShort = context.isEncoder ? past.length + length <= (context.quickLength || -1) : length <= context.quickLength && this.unbroken + room <= QUICK_OUTPUT;
    if (!copies && (!isShort || (length + this.unbroken > 0 && context.runsOver(this.source(), room)))) return false;
    this.work(true);
    past.append(this.source().subarray(0, context.read));
    this.seen += context.written;
    this.unbroken = this.roomLeft === 0 ? this.unbroken + room : 0;
    if ((context.isEncoder && (!copies || this.inputLeft > 0)) || !canBeRepeated(context.isEncoder, past.length, this.seen)) this.forgetPast();
    return true;
  }

  private workHere(): void {
    this.work(this.room <= MOST_AHEAD);
    this.forgetPast();
  }

  write(args: Args): JS {
    this.take(args, false);
    this.next = args.at(7) === undefined ? 0 : sizeIn(args.at(7));
    this.pin(args.at(1), args.at(4));
    this.isBusy = true;
    const { abroad, past } = this;
    if (abroad !== null) {
      if (!abroad.isReady(this.end - this.from, this.flush)) return void this.ask(abroad);
      this.work();
    } else if (past === null || !this.mayMove) this.workHere();
    else if (!this.workBriefly(past)) return void (mayWait() ? soon(new Deciding(this)) : this.decide(false));
    return void soon(this.afterWrite);
  }

  decide(isForHere: boolean): void {
    const past = isForHere && mayStay(this.context) ? null : this.past;
    const abroad = past === null ? null : Abroad.of(this.mode, this.settings.subarray(0, 2 * this.settingCount), past, this.seen);
    if (abroad === null) {
      this.workHere();
      return soon(this.afterWrite);
    }
    this.past = null;
    this.owed = 0;
    this.context.free();
    abroad.dictionary = copyOf(this.dictionary);
    abroad.pledged = this.pledged;
    this.ask((this.abroad = abroad));
  }

  private ask(abroad: Abroad): void {
    try {
      abroad.ask(this.source(), this.room, this.next, this.flush, new Heard(this, abroad));
    } catch {
      this.hasFailed = !abroad.lacksMemory();
      soon(this.afterWrite);
    }
  }

  goOn(): void {
    this.work();
    this.finish(null, undefined, 0);
  }

  /** In the place of those that were */
  private pin(input: JS, out: JS): void {
    addPins(this.pinnedInput, -1);
    addPins(this.pinnedOutput, -1);
    addPins((this.pinnedInput = blockIn(input)), 1);
    addPins((this.pinnedOutput = blockIn(out)), 1);
    if (out === null) this.input = this.out = null;
  }

  writeSync(args: Args): JS {
    this.take(args, true);
    this.work();
    this.forgetPast();
    this.input = this.out = null;
    return this.hasFailed ? void this.emitError() : this.publish();
  }

  private later(finishing: Finishing): void {
    this.isBusy = true;
    soon(finishing);
  }

  becomeIdle(): void {
    this.isBusy = false;
    this.pin(null, null);
    if (this.closesLater) this.close();
  }

  finish(all: Handler | null, output: JS, read: int): void {
    loop.isWoken = true;
    this.isBusy = false;
    this.pin(null, null);
    if (all !== null) all.call(this, output, output === undefined ? undefined : read, undefined, 2, report);
    else if (this.hasFailed) return this.emitError();
    else this.onWritten?.call(this, this.publish(), undefined, undefined, 1, report);
    if (this.closesLater) this.close();
  }

  private canDoAll(input: Uint8Array, most: int): boolean {
    const context = this.context;
    return (
      (context.isEncoder ? input.length + Math.trunc(input.length / 4) + 1024 : context.announcedLength(input)) <= most &&
      context.canDoAll(input.length)
    );
  }

  private all(input: Uint8Array, most: int): Uint8Array | null {
    try {
      return this.canDoAll(input, most) ? this.context.all(input, most) : null;
    } catch {
      return null;
    }
  }

  writeAll(input: JS, maxOutput: JS, then: JS): boolean {
    const all = new Handler(callback(then, "callback"));
    const most = Math.min(sizeIn(maxOutput), LONG_OUTPUT);
    this.expectIdle();
    const bytes = bytesOf(input, "in");
    const quick = this.context.quickLength;
    if (this.hasBegun || bytes.length > 2048 * (quick || 256) || mayMove(input) || !this.canDoAll(bytes, most)) return false;
    this.pin(input, null);
    const output = bytes.length <= quick ? this.all(bytes, Math.min(most, QUICK_OUTPUT)) : null;
    if (output !== null) {
      const read = this.context.read;
      this.hasBegun = true;
      this.context.free();
      this.later(new Finishing(this, all, newNodeBuffer(output), read));
      return true;
    }
    if (this.dictionary.length > 0 || this.settingCount > MOST_SETTINGS || !hasRoomFor(bytes.length)) return (this.pin(null, null), false);
    this.hasBegun = this.isBusy = true;
    if (bytes.length <= 64 * quick && mayWait()) soon(new Packing(this, all, input, most));
    else this.sendAway(all, input, most);
    return true;
  }

  private sendAway(all: Handler, input: JS, most: int): void {
    const e = errand(Op.Pack, "", "", this.mode), length = bytesOf(input, "in").length;
    hand(e, input, 0, length);
    e.count = most;
    e.facts = new BigInt64Array(2 * this.settingCount);
    for (let i = 0; i < e.facts.length; i++) e.facts[i] = i64(this.settings[i]);
    const client = new Finishing(this, all, undefined, 0);
    if (length <= 256 * this.context.quickLength) compute(e, client);
    else runElsewhere(e, client);
  }

  catchUp(all: Handler, input: JS, most: int, isForHere: boolean): void {
    if (!isForHere) return this.sendAway(all, input, most);
    const output = this.all(bytesOf(input, "in"), most);
    if (output === null) return this.finish(all, undefined, 0);
    const read = this.context.read;
    this.context.free();
    this.finish(all, newNodeBuffer(output), read);
  }

  writeAllSync(input: JS, maxOutput: JS): JS {
    this.expectIdle();
    if (this.hasBegun) return undefined;
    this.onWritten = null;
    const most = Math.min(sizeIn(maxOutput), E.MAX_BYTE_LENGTH);
    this.context.isInputOurs = isOurs(input);
    const output = withBytes(input, bytes =>
      this.all(bytes, Math.min(most, Math.max(32 * bytes.length, LONG_OUTPUT, this.context.announcedLength(bytes)))),
    );
    this.context.isInputOurs = false;
    this.context.free();
    return output === null || output.length > most ? undefined : newNodeBuffer(output);
  }

  reset(): void {
    if (this.isClosed) return;
    if (this.isBusy) throw newError("Cannot reset zlib stream while a write is in progress");
    const { abroad, context } = this;
    if (abroad?.isInFrame === true) return (context.failToReset(), this.emitError(context));
    if (abroad === null && !context.reset()) return this.emitError();
    this.startAnew();
    if (this.mode === Mode.BrotliEncode || this.mode === Mode.BrotliDecode) (this.settingCount = 0), (this.dictionary = new Uint8Array(0));
    if (abroad === null) return;
    context.init(this.dictionary);
    if (this.pledged >= 0) context.pledge(this.pledged);
    for (let i = 0; i < this.settingCount; i++) context.set(this.settings[2 * i] >>> 0, this.settings[2 * i + 1]);
    context.start();
  }

  change(context: ZlibContext, level: i32, strategy: i32): void {
    this.expectIdle();
    this.payUp();
    this.forgetPast();
    if (this.abroad === null ? !context.change(level, strategy) : !context.allows(level, strategy)) return this.emitError(context);
    if (this.mode !== Mode.Deflate && this.mode !== Mode.DeflateRaw) return;
    this.abroad?.setParameters(level, strategy);
    this.settings[3] = level;
    this.settings[7] = strategy;
  }
}

/** It goes by what it is for, and does not change. */
export function sizeOfCoder(v: JS): int {
  return v instanceof Handle ? (v.mode <= Mode.Unzip ? 3390 : [952, 5240, 5369, 96065][v.mode - Mode.BrotliDecode]) : -1;
}

function define(name: Atom, first: Mode, last: Mode, init: Own<(self: Handle, args: Args) => JS>): JSObject {
  const c = new Native<Handle>(name, v => (v instanceof Handle ? v : null));
  c.method("close", 0, self => void self.close());
  c.method("init", 0, init);
  c.field(
    "onerror",
    self => self.onError?.f,
    (self, f) => void (E.isCallable(f) && (self.onError = new Handler(f))),
  );
  c.method("params", 0, (self, args) => {
    const context = self.context;
    if (!(context instanceof ZlibContext)) return undefined;
    return void self.change(context, int32(args.at(0), "level"), int32(args.at(1), "strategy"));
  });
  c.method("reset", 0, self => void self.reset());
  c.method("write", 0, (self, args) => self.write(args));
  c.method("writeSync", 0, (self, args) => self.writeSync(args));
  c.method("writeAll", 0, (self, args) => self.writeAll(args.at(0), args.at(1), args.at(2)));
  c.method("writeAllSync", 0, (self, args) => self.writeAllSync(args.at(0), args.at(1)));
  return c.finish(0, (args, shape) => new Handle(shape, integer(args.at(0), "mode", first, last) as Mode));
}

function int32(v: JS, name: string): i32 {
  return integer(v, name, -2147483648, 2147483647);
}

function initZlib(self: Handle, args: Args): JS {
  const window = int32(args.at(0), "windowBits"), level = int32(args.at(1), "level");
  const memory = int32(args.at(2), "memLevel"), strategy = int32(args.at(3), "strategy");
  self.init(args.at(4), "writeResult", args.at(5), "writeCallback", args.at(6));
  if (!self.choose(0, window) || !self.choose(1, level) || !self.choose(2, memory) || !self.choose(3, strategy) || !self.context.start()) self.close();
  return undefined;
}

function initBrotli(self: Handle, args: Args): JS {
  const isReady = self.init(args.at(1), "writeResult", args.at(2), "writeCallback", args.at(3));
  const values = expectWords(args.at(0), "params");
  if (!isReady) self.emitError();
  else if (self.setAll(values)) return true;
  else self.close();
  return false;
}

function initZstd(self: Handle, args: Args): JS {
  const fail = (message: string): never => {
    self.close();
    throw errorWithCode(realm.errorProto, "ERR_ZLIB_INITIALIZATION_FAILED", message);
  };
  const isReady = self.init(args.at(2), "writeState", args.at(3), "processCallback", args.at(4));
  const pledged = args.at(1);
  if (pledged !== undefined) {
    if (typeof pledged !== "number") throw typeErrorWith("ERR_INVALID_ARG_TYPE", "pledgedSrcSize must be a number");
    if (!Number.isSafeInteger(pledged)) throw outOfRange("pledgedSrcSize must be a safe integer");
    if (pledged < 0) throw outOfRange("pledgedSrcSize must be non-negative");
    self.context.pledge((self.pledged = pledged as int));
  }
  if (!isReady) fail("Failed to load zstd dictionary");
  return self.setAll(expectWords(args.at(0), "initParamsArray")) ? undefined : fail("Setting parameter failed");
}

export function zlib(): JSObject {
  const all = new Loose(E.rootShape(null));
  all.append("NativeZlib", define("NativeZlib", Mode.Deflate, Mode.Unzip, initZlib), P.All);
  all.append("NativeBrotli", define("NativeBrotli", Mode.BrotliDecode, Mode.BrotliEncode, initBrotli), P.All);
  all.append("NativeZstd", define("NativeZstd", Mode.ZstdCompress, Mode.ZstdDecompress, initZstd), P.All);
  expose(all, "crc32", 1, (self, args) => {
    const data = args.at(0);
    if (typeof data !== "string" && !isBinary(data))
      invalidArgument("data", "of type string or an instance of Buffer, TypedArray, or DataView", data);
    const value = args.at(1) === undefined ? 0 : integer(args.at(1), "value", 0, 4294967295);
    return withBytes(data, bytes => crc32(bytes, value));
  });
  exposeZipping(all);
  return all;
}
