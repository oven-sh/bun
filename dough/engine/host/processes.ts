"use dough";
import { bitsOf, Descriptor, EMPTY, errorOf, latin1, Launch, Path, socketPair, store64, sys, withUtf8 } from "dough";
import { isSwitchedOn } from "../../bun/sys/switches.ts";
import * as calls from "../../bun/sys/calls.ts";
import { open } from "../../bun/sys/disk.ts";
import { Gathered } from "../../bun/sys/gathered.ts";
import { Offspring } from "../../bun/sys/offspring.ts";
import { decode, Encoding } from "./text.ts";
import type { Errno, Identity } from "dough";
import { KeepAlive, raised, Ready, soon, Task, Watched } from "../../bun/net/poller.ts";
import * as E from "../index.ts";
import { Args, JSObject, Loose, method, realm } from "../index.ts";
import type { JS } from "../index.ts";
import { noteProcess } from "./carried.ts";
import { Call, checkpoint, enter, leave, urgent } from "./loop.ts";
import { bytesOf, callback, expose, integer, system, text, whenCollected } from "./system.ts";
import { eachGlobal, former } from "./renewal.ts";

const AGAIN = -11;
const NEVER_WAITS = -1;
const NON_BLOCKING = 0o4000;

export function succeeded(result: int, call: string, path: string = ""): int {
  return system(() => {
    if (result < 0) throw errorOf(result, call, path);
    return result;
  });
}

function int32At(args: Args, i: u32): i32 {
  return integer(args.at(i) ?? 0, "value", -2147483648, 2147483647);
}

function texts(v: JS): string[] {
  return E.listFrom(v).map(s => text(s, "argument"));
}

class Pretend extends Task {
  constructor(private readonly waiting: Waiting) {
    super();
  }

  run(): void {
    this.waiting.ready(Ready.ToRead | Ready.ToWrite);
  }
}

class Waiting extends Watched {
  private reader: Call | null = null;
  private writer: Call | null = null;
  private isReferenced = true;
  private isBusy = false;
  private readonly keep = new KeepAlive();
  /** Why the kernel does not watch it, though it could */
  trouble: int = 0;

  protected get isKnownToScripts(): boolean {
    return true;
  }

  protected update(): void {
    const events = (this.reader === null ? 0 : Ready.ToRead) | (this.writer === null ? 0 : Ready.ToWrite);
    this.keep.set(events !== 0 && this.isReferenced);
    if (events === 0) return this.ignore();
    const result = this.want(events);
    this.trouble = result === NEVER_WAITS ? 0 : result;
    if (result < 0) soon(new Pretend(this));
  }

  /** Ahead of time, so that whoever depends on it can give up at once. */
  expect(toWrite: boolean): int {
    return this.want(toWrite ? Ready.ToWrite : Ready.ToRead);
  }

  once(toWrite: boolean, call: Call | null): void {
    if (this.isClosed) return;
    if (toWrite) this.writer = call;
    else this.reader = call;
    if (!this.isBusy) this.update();
  }

  reference(yes: boolean): void {
    this.isReferenced = yes;
    if (!this.isBusy) this.update();
  }

  ready(events: u32): void {
    this.isBusy = true;
    for (const toWrite of [false, true]) {
      const call = toWrite ? this.writer : this.reader;
      if (call === null || (events & ~(toWrite ? Ready.ToRead : Ready.ToWrite)) === 0) continue;
      this.once(toWrite, null);
      enter();
      call.run(undefined);
      leave();
      checkpoint();
    }
    this.isBusy = false;
    this.update();
  }

  abandon(): void {
    this.take()?.[Symbol.dispose]();
  }

  take(): Descriptor | null {
    this.reader = this.writer = null;
    this.keep.set(false);
    return this.release();
  }
}

class Child extends Waiting {
  private readonly era: E.Era = realm.era;

  protected get isKnownToScripts(): boolean {
    return false;
  }

  ready(events: u32): void {
    if (!this.hasEnded()) return this.update();
    urgent.look?.run();
    if (!this.era.isOver) return super.ready(events);
    this.take()?.[Symbol.dispose]();
  }

  constructor(
    fd: Own<Descriptor>,
    readonly process: Offspring,
  ) {
    super(fd);
  }

  hasEnded(): boolean {
    const fd = this.descriptor();
    return fd === null || this.process.hasEnded(fd);
  }

  /** It is still waited for. */
  abandon(): void {
    if (this.isClosed) return;
    this.process.signal(9);
    this.giveTo(null);
    this.update();
  }
}

/** What the modules that are written in JavaScript hold in place of the number of a descriptor. */
export class Handle extends Loose {
  readonly gathered = new Gathered();

  constructor(readonly waiting: Waiting) {
    super(handleShape ?? makeHandleShape());
    waiting.enlist();
    whenCollected(this, () => waiting.take()?.[Symbol.dispose]());
  }
}

export function handleOf(opened: Own<Descriptor | Errno>, call: string, path: string = ""): JS {
  return typeof opened === "number" ? succeeded(opened, call, path) : new Handle(new Waiting(opened));
}

let handleShape: E.Shape | null = null;
eachGlobal<E.Shape | null>(it => former(handleShape, (handleShape = it)), () => null);
export const chunk = new Uint8Array(262144);

function readUpToHalf(fd: Descriptor): int {
  let size = calls.read(fd, chunk);
  while (size >= 65536 && size <= chunk.length / 2) {
    const n = sys.receive(fd, chunk.subarray(size), 0x40);
    if (n <= 0) break;
    size += n;
  }
  return size;
}

/** The status as `wait` gives it, then the fields of `struct rusage`. Or else why it is not known */
function ending(process: Offspring): JS {
  if (process.trouble < 0) return process.trouble;
  const all: JS[] = [process.status[0]];
  for (const n of process.usage) all.push(Number(n));
  return E.arrayOf(all);
}

function piece(n: int, call: string): JS {
  return n === AGAIN ? undefined : succeeded(n, call) === 0 ? null : E.newBytes(E.blockOf(chunk.slice(0, n)));
}

/** The two times in microseconds, then the other fields of `struct rusage` */
/** Sixteen doubles */
function putUsage(isForThread: boolean, into: Uint8Array): void {
  const usage = new BigInt64Array(18);
  sys.usage(isForThread ? 1 : 0, usage);
  for (let i = 0; i < 16 && i * 8 + 8 <= into.length; i++) {
    store64(into, i * 8, bitsOf(i < 2 ? Number(usage[2 * i]) * 1e6 + Number(usage[2 * i + 1]) : Number(usage[i + 2])));
  }
}

function availableMemory(): number {
  const opened = open("/proc/meminfo", 0, 0);
  if (typeof opened === "number") return 0;
  using fd = opened;
  const bytes = new Uint8Array(256), count = calls.read(fd, bytes), all = decode(bytes.subarray(0, Math.max(count, 0)), Encoding.Latin1);
  const at = all.indexOf("MemAvailable:");
  return at < 0 ? 0 : parseInt(all.slice(at + 13), 10) * 1024;
}

function aboutMachine(what: JS): JS {
  const available = what === "free" ? availableMemory() : 0;
  if (available > 0) return available;
  const all = new BigInt64Array(14);
  sys.describeMachine(all);
  if (what === "free") return Number(all[5]) * Number(all[13] & 0xffffffffn);
  if (what === "uptime") return Number(all[0]);
  if (what === "memory") return Number(all[4]) * Number(all[13] & 0xffffffffn);
  return E.arrayOf([1, 2, 3].map<JS>(i => Math.ceil((Number(all[i]) / 65536) * 100) / 100));
}

function aboutKernel(field: int): string {
  const all = new Uint8Array(390);
  sys.describeKernel(all);
  const part = all.subarray(field * 65, field * 65 + 65);
  return decode(part.subarray(0, part.indexOf(0)), Encoding.Utf8);
}

function makeHandleShape(): E.Shape {
  const proto = E.newProto(realm.objectProto);
  const act = (name: Atom, body: Own<(w: Waiting, args: Args) => JS>): void =>
    void method(proto, name, 0, (self, args) => (self instanceof Handle ? body(self.waiting, args) : E.throwType("Not a handle")));
  const use = (name: Atom, call: string, body: Own<(fd: Descriptor, args: Args) => JS>): void =>
    act(name, (w, args) => {
      const fd = w.descriptor();
      return fd === null ? succeeded(-9, call) : body(fd, args);
    });
  E.accessor(proto, "fd", self => (self instanceof Handle ? (self.waiting.descriptor()?.number ?? -1) : -1), null);
  act("close", w => void w.take()?.[Symbol.dispose]());
  act("release", w => w.take()?.release() ?? -1);
  act("reference", (w, args) => void w.reference(E.toBoolean(args.at(0))));
  act("once", (w, args) => void w.once(args.at(0) === true, args.at(1) === null ? null : new Call(callback(args.at(1), "callback"))));
  /** Undefined if there is nothing yet, and null at the end. */
  use("read", "read", fd => piece(readUpToHalf(fd), "read"));
  /** The same, but how much it is. It is kept for `take`. */
  method(proto, "gather", 0, (self, args) => {
    if (!(self instanceof Handle)) return E.throwType("Not a handle");
    const fd = self.waiting.descriptor(), most = args.at(0);
    if (fd === null) return succeeded(-9, "recv");
    const n = self.gathered.receive(fd, typeof most === "number" && most < 1 << 20 ? most >>> 0 : 1 << 20, chunk);
    return n === AGAIN ? undefined : succeeded(n, "recv") === 0 ? null : n;
  });
  method(proto, "take", 0, self => (self instanceof Handle ? E.newBytes(E.blockOf(self.gathered.take())) : E.throwType("Not a handle")));
  act("expect", (w, args) => w.expect(args.at(0) === true));
  use("write", "write", (fd, args) => {
    const n = calls.write(fd, bytesOf(args.at(0), "data"));
    return n === AGAIN ? 0 : succeeded(n, "write");
  });
  /** To a poll: a handle, the events (none to take it out), and what `heard` calls it */
  use("add", "epoll_ctl", (poll, args) => {
    const [handle, events] = [args.at(0), int32At(args, 1) >>> 0];
    const fd = handle instanceof Handle ? handle.waiting.descriptor() : null;
    return fd === null ? -9 : sys.changePoll(poll, events === 0 ? 2 : 1, fd, new Uint32Array([events, int32At(args, 2) >>> 0, 0]));
  });
  /** A bit for each */
  use("heard", "epoll_wait", (poll, args) => {
    const rows = new Uint32Array(3 * 4), count = sys.poll(poll, rows, int32At(args, 0));
    let all = 0;
    for (let i = 0; i < count; i++) all |= rows[3 * i + 1];
    return all;
  });
  use("shutdown", "shutdown", (fd, args) => sys.shutdown(fd, args.at(0) === 0 ? 0 : 1));
  const ask = (name: Atom, body: Own<(child: Child, args: Args) => JS>): void =>
    act(name, (w, args) => (w instanceof Child ? body(w, args) : E.throwType("Not a process")));
  ask("signal", (child, args) => succeeded(child.process.signal(integer(args.at(0), "signal", 0, 255)), "kill"));
  ask("hasEnded", child => child.hasEnded());
  ask("putDown", (child, args) => void child.process.putDown(int32At(args, 0)));
  ask("reap", child => (child.process.awaitEnd(), ending(child.process)));
  return (handleShape = E.rootShape(proto));
}

const FAR_TOO_MUCH = 1 << 27;
const inBytes = (it: string): string => withUtf8(it, bytes => latin1(bytes));
const lengthOfAll = (all: string[]): int => all.reduce<int>((sum, it) => sum + it.length, 0);

/** Its number, and a handle for it or why there is none */
function launch(args: Args): JS {
  E.shadowing.hasAsked = true;
  const path = text(args.at(0), "file");
  const words = texts(args.at(1));
  const environment = texts(args.at(2));
  const directory = text(args.at(3), "cwd");
  if (lengthOfAll(words) + lengthOfAll(environment) > FAR_TOO_MUCH) return succeeded(-7, "posix_spawn", path);
  if (args.at(6) === -1 || args.at(7) === -1) return succeeded(-22, "posix_spawn", path);
  const who: Identity = { isDetached: E.toBoolean(args.at(5)), user: E.toInt32(args.at(6) ?? -1), group: E.toInt32(args.at(7) ?? -1) };
  noteProcess();
  using plan = new Launch();
  plan.takesTerminal = args.at(8) === true;
  for (const fd of E.listFrom(args.at(4))) {
    const taken = fd instanceof Handle ? fd.waiting.take() : null;
    if (taken !== null) plan.give(taken);
    else plan.share(fd instanceof Handle ? -1 : integer(fd, "fd", -1, 2147483647));
  }
  const group = args.at(9);
  const members = group instanceof Handle ? group.waiting.take() : null;
  if (members !== null) plan.join(members);
  const pid =
    args.at(10) === true
      ? plan.start(inBytes(path), words.map(inBytes), environment, inBytes(directory), who, true)
      : plan.start(path, words, environment, directory, who);
  if (pid < 0) return plan.couldNotJoin ? succeeded(pid, "clone3") : succeeded(pid, "posix_spawn", path);
  const process = new Offspring(pid), herald = process.herald();
  if (typeof herald !== "number") return E.arrayOf([pid, new Handle(new Child(raised(herald), process))]);
  process.putDown(herald);
  return succeeded(herald, "pidfd_open");
}

/** Unless the loop counts on it. False if it is not open */
function makeBlocking(number: i32, isWanted: boolean): boolean {
  const copy = calls.duplicate(number, 1030, 3);
  if (typeof copy === "number") return copy !== -9;
  using fd = copy;
  const flags = sys.getFlags(fd, 3);
  if (isWanted && flags >= 0 && (flags & NON_BLOCKING) !== 0 && !Descriptor.isOwned(number)) sys.setFlags(fd, 4, flags & 0o2000);
  return true;
}

/** The first end does not block. */
function newPair(neitherBlocks: boolean): JS {
  const made = socketPair(1);
  if (typeof made === "number") return succeeded(made, "socketpair");
  const [ours, theirs] = made;
  sys.setFlags(ours, 4, NON_BLOCKING);
  if (neitherBlocks) sys.setFlags(theirs, 4, NON_BLOCKING);
  const a = new Waiting(raised(ours));
  const b = new Waiting(raised(theirs));
  return E.arrayOf([new Handle(a), new Handle(b)]);
}

/** Undefined if it cannot be had */
function fileInMemory(bytes: Uint8Array): JS {
  const fd = !isSwitchedOn("BUN_FEATURE_FLAG_DISABLE_MEMFD") ? sys.newMemoryFile(Path.of("spawn_stdio_stdin")!, 1) : -38;
  if (typeof fd === "number") return undefined;
  let at = 0;
  for (let n = 1; at < bytes.length && n > 0; at += Math.max(n, 0)) n = sys.writeAt(fd, bytes.subarray(at), at);
  if (at === bytes.length) return new Handle(new Waiting(raised(fd)));
  fd[Symbol.dispose]();
  return undefined;
}

/** `refuse` gets the name and the value if there is a null byte in them. */
function variablesIn(all: JS, refuse: JS): JS {
  const names = E.enumerate(all), pairs: JS[] = [];
  for (;;) {
    const name = names instanceof E.NameEnumerator ? names.step() : names.step();
    if (name === EMPTY) return E.arrayOf(pairs);
    const value = E.getV(all, E.toKey(name));
    if (value === undefined) continue;
    const pair = E.concatFew(E.toStr(name), "=", E.toStr(value), "", "");
    if (pair.includes("\0")) E.call2(refuse, undefined, name, pair.slice(E.toStr(name).length + 1));
    pairs.push(pair);
  }
}

export function exposeProcesses(b: JSObject): void {
  expose(b, "variablesIn", 2, (self, args) => variablesIn(args.at(0), args.at(1)));
  expose(b, "fileInMemory", 1, (self, args) => fileInMemory(bytesOf(args.at(0), "bytes")));
  expose(b, "launch", 11, (self, args) => launch(args));
  expose(b, "usage", 2, (self, args) => void putUsage(args.at(0) === true, bytesOf(args.at(1), "into")));
  expose(b, "aboutMachine", 1, (self, args) => aboutMachine(args.at(0)));
  expose(b, "aboutKernel", 1, (self, args) => aboutKernel(integer(args.at(0), "field", 0, 5)));
  expose(b, "socketPair", 1, (self, args) => newPair(args.at(0) === true));
  expose(b, "killAndReap", 1, (self, args) => void new Offspring(integer(args.at(0), "pid", 1, 2147483647)).putDown(0));
  expose(b, "makeBlocking", 2, (self, args) => makeBlocking(int32At(args, 0), args.at(1) === true));
  expose(b, "duplicate", 1, (self, args) => handleOf(calls.duplicate(int32At(args, 0), 1030, 3), "dup"));
  expose(b, "adopt", 1, (self, args) => handleOf(Descriptor.adopt(int32At(args, 0)), "open"));
  expose(b, "openHandle", 3, (self, args) => {
    const path = text(args.at(0), "path");
    const made = Path.of(path);
    const opened = made === null ? -22 : calls.open(-100, made, int32At(args, 1) >>> 0, int32At(args, 2) >>> 0);
    return handleOf(typeof opened === "number" ? opened : raised(opened), "open", path);
  });
  expose(b, "adoptHandle", 1, (self, args) => {
    const fd = Descriptor.adopt(int32At(args, 0));
    if (typeof fd !== "number") sys.setFlags(fd, 4, NON_BLOCKING);
    return handleOf(fd, "open");
  });
  expose(b, "sys_kill", 2, (self, args) => succeeded(sys.kill(int32At(args, 0), integer(args.at(1), "signal", 0, 255)), "kill"));
  expose(b, "sys_umask", 1, (self, args) => sys.setMask(int32At(args, 0) & 0o777));
  expose(b, "sys_fchmod", 2, (self, args) => succeeded(calls.changeModeOf(int32At(args, 0), int32At(args, 1) >>> 0), "fchmod"));
  expose(b, "sys_fchown", 3, (self, args) => succeeded(calls.changeOwnerOf(int32At(args, 0), int32At(args, 1), int32At(args, 2)), "fchown"));
  expose(b, "sys_fdatasync", 1, (self, args) => succeeded(calls.flushData(int32At(args, 0)), "fdatasync"));
  expose(b, "sys_getpriority", 2, (self, args) => succeeded(sys.getPriority(int32At(args, 0), int32At(args, 1)), "getpriority"));
  expose(b, "sys_setpriority", 3, (self, args) => succeeded(sys.setPriority(int32At(args, 0), int32At(args, 1), int32At(args, 2)), "setpriority"));
  expose(b, "newPoll", 0, () => {
    const made = sys.newPoll(0o2000000);
    return handleOf(typeof made === "number" ? made : raised(made), "epoll_create1");
  });
}
