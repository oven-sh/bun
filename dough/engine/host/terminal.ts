"use dough";
// `Bun.Terminal`, from runtime/api/bun/Terminal.rs
import { Descriptor, load32, Path, store32, sys, utf8Length } from "dough";
import { KeepAlive, Ready, Watched } from "../../bun/net/poller.ts";
import { Queue } from "../../bun/net/queue.ts";
import * as E from "../index.ts";
import { JSObject, Loose, P } from "../index.ts";
import type { JS } from "../index.ts";
import { checkpoint } from "./loop.ts";
import { given, Handler, isBinary, Native, newNodeBuffer, refuseThis, resolved, systemError, withBytes } from "./net/shared.ts";
import { expose, newError, whenCollected } from "./system.ts";
import { wrongProperty } from "./validators.ts";

const AGAIN = -11;
const GATHERED = 4096;
const READ_WRITE_NO_CONTROL = 0o402;
const NON_BLOCKING = 0o4000;
/** Where they are in `struct termios` */
const enum At {
  Input = 0,
  Output = 4,
  Control = 8,
  Local = 12,
  Characters = 17,
}
const CHARACTERS = new Uint8Array([3, 0x1c, 0x7f, 21, 4, 0, 1, 0, 17, 19, 26, 0, 18, 15, 23, 22]);
const chunk = new Uint8Array(65536);

function setSize(fd: Descriptor, columns: u16, rows: u16): int {
  return sys.setTerminalSize(fd, 0x5414, new Uint16Array([rows, columns, 0, 0]));
}

function setUp(fd: Descriptor): void {
  const settings = new Uint8Array(36);
  if (sys.getTerminalOf(fd, 0x5401, settings) < 0) return;
  store32(settings, At.Input, 0o66402);
  store32(settings, At.Output, 0o5);
  store32(settings, At.Control, 0o2277);
  store32(settings, At.Local, 0o105073);
  settings.set(CHARACTERS, At.Characters);
  sys.setTerminalOf(fd, 0x5402, settings);
}

function handlerIn(options: JSObject, name: Atom): Handler | null {
  const f = given(options, name);
  return E.isCallable(f) ? new Handler(f) : null;
}

/** The same terminal by another number, which has events of its own */
class Pen extends Watched {
  pair: Pair | null = null;

  ready(events: u32): void {
    this.pair?.onRoom();
  }

  close(): void {
    this.dispose();
  }
}

class Pair extends Watched {
  /** While something may still be heard of it */
  private self: JSObject | null = null;
  private onData: Handler | null = null;
  private onExit: Handler | null = null;
  private onDrain: Handler | null = null;
  private readonly unsent = new Queue();
  private readonly keep = new KeepAlive();
  private isOver = false;
  private isReferenced = true;
  private cooked: Uint8Array | null = null;
  wasClosed = false;
  isForOneChild = false;

  constructor(
    master: Own<Descriptor>,
    private peer: Descriptor | null,
    private readonly pen: Pen,
  ) {
    super(master);
    pen.pair = this;
    pen.giveTo(null);
  }

  /** What could not be started, if anything */
  prepare(): string {
    if (this.pen.want(Ready.ToWrite | Ready.Once) < 0) return "writer";
    return this.want(Ready.ToRead | Ready.Once) < 0 || (this.read(), this.isOver) ? "reader" : "";
  }

  start(self: JSObject, onData: Handler | null, onExit: Handler | null, onDrain: Handler | null): void {
    this.self = self;
    this.onData = onData;
    this.onExit = onExit;
    this.onDrain = onDrain;
    this.update();
  }

  get peerNumber(): i32 {
    return this.peer?.number ?? -1;
  }

  private update(): void {
    this.keep.set(this.isReferenced && !this.isOver);
    if (this.isOver) this.ignore(), this.pen.ignore();
  }

  private awaitRoom(): void {
    if (this.pen.want(Ready.ToWrite | Ready.Once) < 0) this.close();
  }

  private tell(handler: Handler | null, values: JS[]): void {
    const self = this.self;
    if (self !== null) handler?.callWith(self, [self, ...values], thrown => E.host.report(thrown));
  }

  private end(code: int): void {
    if (this.isOver) return;
    this.isOver = true;
    this.unsent.clear();
    this.update();
    this.tell(this.onExit, [code, null]);
    this.self = this.onData = this.onExit = this.onDrain = null;
  }

  private read(): void {
    for (let fd = this.descriptor(); fd !== null && !this.isOver; fd = this.descriptor()) {
      const n = sys.read(fd, chunk);
      if (n === AGAIN) return this.want(Ready.ToRead | Ready.Once) < 0 ? this.end(1) : undefined;
      if (n <= 0) return this.end(n === 0 ? 0 : 1);
      if (this.onData !== null) this.tell(this.onData, [newNodeBuffer(chunk.slice(0, n))]);
    }
  }

  private flush(): int {
    for (const fd = this.pen.descriptor(); fd !== null && this.unsent.length > 0; ) {
      const n = sys.write(fd, this.unsent.waiting());
      if (n === AGAIN) break;
      if (n < 0) return this.close(), n;
      this.unsent.drop(n);
    }
    if (this.unsent.length > 0) this.awaitRoom();
    return 0;
  }

  onRoom(): void {
    if (this.unsent.length > 0 && this.flush() === 0 && this.unsent.length === 0) this.tell(this.onDrain, []);
    checkpoint();
  }

  ready(events: u32): void {
    this.read();
    checkpoint();
  }

  write(data: JS): int {
    const hadSome = this.unsent.length > 0;
    const length = withBytes(data, bytes => (this.isOver || this.unsent.add(bytes), bytes.length));
    if (length === 0 || this.isOver) return length;
    if (this.unsent.hasGap) E.throwRange("Out of memory");
    if (this.unsent.length < GATHERED) return this.awaitRoom(), length;
    const result = this.flush();
    if (result < 0) throw systemError(result, "write", "");
    if (hadSome && this.unsent.length === 0) this.tell(this.onDrain, []);
    return length;
  }

  resize(columns: u16, rows: u16): boolean {
    const fd = this.descriptor();
    return fd !== null && setSize(fd, columns, rows) >= 0;
  }

  private settings(): Uint8Array | null {
    const [fd, settings] = [this.descriptor(), new Uint8Array(36)];
    return fd !== null && sys.getTerminalOf(fd, 0x5401, settings) >= 0 ? settings : null;
  }

  private change(settings: Uint8Array): boolean {
    const fd = this.descriptor();
    return fd !== null && sys.setTerminalOf(fd, 0x5402, settings.subarray(0, 36)) >= 0;
  }

  flags(at: At): u32 {
    const settings = this.settings();
    return settings === null ? 0 : load32(settings, at);
  }

  setFlags(at: At, value: number): void {
    const settings = this.settings();
    if (settings === null) return;
    store32(settings, at, value !== value ? 0xffffffff : Math.max(0, Math.min(value, 0xffffffff)) >>> 0);
    this.change(settings);
  }

  setRaw(yes: boolean): boolean {
    if (yes === (this.cooked !== null)) return true;
    const cooked = this.cooked ?? this.settings();
    if (cooked === null) return false;
    const wanted = cooked.slice();
    if (yes) {
      store32(wanted, At.Input, (load32(wanted, At.Input) & ~0o2462) >>> 0);
      store32(wanted, At.Output, (load32(wanted, At.Output) | 0o4) >>> 0);
      store32(wanted, At.Control, (load32(wanted, At.Control) | 0o60) >>> 0);
      store32(wanted, At.Local, (load32(wanted, At.Local) & ~0o100013) >>> 0);
      wanted[At.Characters + 5] = 0;
      wanted[At.Characters + 6] = 1;
    }
    if (!this.change(wanted)) return false;
    this.cooked = yes ? cooked.slice() : null;
    return true;
  }

  reference(yes: boolean): void {
    this.isReferenced = yes;
    this.update();
  }

  private closePeer(): void {
    const peer = this.peer;
    this.peer = null;
    peer?.[Symbol.dispose]();
  }

  childEnded(): void {
    this.read();
    if (this.wasClosed) return;
    this.closePeer();
    this.read();
    this.reference(false);
  }

  close(): void {
    if (this.wasClosed) return;
    this.wasClosed = true;
    this.end(0);
    this.dispose();
    this.pen.close();
    this.closePeer();
  }

  abandon(): void {
    this.self = null;
    this.close();
  }
}

function open(columns: u16, rows: u16): Pair | string {
  const path = Path.of("/dev/ptmx");
  const master = path === null ? -22 : sys.open(-100, path, READ_WRITE_NO_CONTROL | NON_BLOCKING, 0);
  if (typeof master === "number") return "Failed to open PTY";
  const isUnlocked = sys.unlockTerminal(master, 0x40045431, new Int32Array(1)) >= 0;
  const peer = isUnlocked ? sys.openPeer(master, 0x5441, READ_WRITE_NO_CONTROL) : -1;
  if (typeof peer === "number") return master[Symbol.dispose](), "Failed to open PTY";
  const copy = sys.duplicate(master.number, 1030, 3);
  if (typeof copy === "number") return master[Symbol.dispose](), peer[Symbol.dispose](), "Failed to duplicate PTY file descriptor";
  setSize(peer, columns, rows);
  setUp(peer);
  return new Pair(master, peer, new Pen(copy));
}

class Terminal extends Loose {
  constructor(
    shape: E.Shape,
    readonly pair: Pair,
  ) {
    super(shape);
    whenCollected(this, () => pair.abandon());
  }

  className(): string {
    return "Terminal";
  }

  expectOpen(): Pair {
    if (this.pair.wasClosed) throw newError("Terminal is closed");
    return this.pair;
  }
}

function sizeIn(options: JSObject, name: Atom, usual: u16): u16 {
  const n = E.toInt32(given(options, name) ?? 0);
  return n > 0 && n <= 65535 ? n : usual;
}

function expectSize(v: JS, name: string): u16 {
  const n = typeof v === "number" ? E.toInt32(v) : 0;
  if (n > 0 && n <= 65535) return n;
  throw newError("resize() requires valid " + name + " argument");
}

function make(options: JS, shape: E.Shape): Terminal {
  if (!(options instanceof JSObject)) throw newError("Terminal constructor requires an options object");
  const [columns, rows, name] = [sizeIn(options, "cols", 80), sizeIn(options, "rows", 24), given(options, "name")];
  if (name !== undefined && typeof name !== "string") wrongProperty("name", "string", name);
  if (name !== undefined && utf8Length(name) > 128) throw newError("Terminal name too long (max 128 characters)");
  const [onData, onExit, onDrain] = [handlerIn(options, "data"), handlerIn(options, "exit"), handlerIn(options, "drain")];
  const pair = open(columns, rows);
  if (typeof pair === "string") throw newError(pair);
  const missing = pair.prepare();
  if (missing !== "") throw (pair.close(), newError("Failed to start terminal " + missing));
  const made = new Terminal(shape, pair);
  pair.start(made, onData, onExit, onDrain);
  return made;
}

function defineClass(): JSObject {
  const c = new Native<Terminal>("Terminal", v => (v instanceof Terminal ? v : null));
  const flags = (name: Atom, at: At): void =>
    c.field(
      name,
      t => t.pair.flags(at),
      (t, v) => void (t.pair.wasClosed || t.pair.setFlags(at, E.toNumber(v))),
    );
  c.method("close", 0, t => void t.pair.close());
  c.getter("closed", t => t.pair.wasClosed);
  flags("controlFlags", At.Control);
  flags("inputFlags", At.Input);
  flags("localFlags", At.Local);
  flags("outputFlags", At.Output);
  c.method("ref", 0, t => void t.pair.reference(true));
  c.method("resize", 2, (t, args) => {
    if (!t.expectOpen().resize(expectSize(args.at(0), "cols"), expectSize(args.at(1), "rows"))) throw newError("Failed to resize terminal");
    return undefined;
  });
  c.method("setRawMode", 1, (t, args) => {
    if (!t.expectOpen().setRaw(E.toBoolean(args.at(0)))) throw newError("Failed to set raw mode");
    return undefined;
  });
  c.method("unref", 0, t => void t.pair.reference(false));
  c.method("write", 1, (t, args) => {
    const [pair, data] = [t.expectOpen(), args.at(0)];
    if (data == null) throw newError("write() requires data argument");
    if (typeof data !== "string" && !(data instanceof E.StringObject) && !isBinary(data))
      throw newError("write() argument must be a string or ArrayBuffer");
    return pair.write(data);
  });
  const made = c.finish(0, (args, shape) => make(args.at(0), shape));
  const dispose = (self: JS): JS => (self instanceof Terminal ? (self.pair.abandon(), resolved(undefined)) : refuseThis("Terminal", self));
  c.proto.append(E.symAsyncDispose, E.newNative("[Symbol.asyncDispose]", 0, self => dispose(self)), P.Hidden);
  return made;
}

export function exposeTerminals(binding: JSObject): void {
  let c: JSObject | null = null;
  const about = (name: Atom, body: Own<(pair: Pair) => JS>): void =>
    expose(binding, name, 1, (self, args) => {
      const t = args.at(0);
      return t instanceof Terminal ? body(t.pair) : undefined;
    });
  expose(binding, "terminalClass", 0, () => (c ??= defineClass()));
  about("peerOfTerminal", pair => pair.peerNumber);
  about("isForOneChild", pair => pair.isForOneChild);
  about("keepForOneChild", pair => void (pair.isForOneChild = true));
  about("childOfTerminalEnded", pair => void pair.childEnded());
  about("abandonTerminal", pair => void pair.abandon());
}
