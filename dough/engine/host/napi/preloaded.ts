"use dough";
// Calls what bun/sys/preloaded.ts describes. What may take long gets a thread.
import { addressOf, contact, Descriptor, getenv, isArm64, pipe, u64 } from "dough";
import { callLeaf, foreignView, mayBeForeign } from "dough/foreign";
import { KeepAlive, raised, Ready, soon, Task, Watched } from "../../../bun/net/poller.ts";
import { Found, Preloaded, preloaded, Seeker } from "../../../bun/sys/preloaded.ts";
import * as E from "../../index.ts";
import { addressOfText, putCode, symbolIn } from "./library.ts";
import { at, low, peek, peek32, peek8, poke, poke32, size } from "./memory.ts";

const enum Job {
  Function = 0,
  Arguments = 8,
  Result = 64,
  Errno = 72,
  FindErrno = 80,
  Close = 88,
  Descriptor = 96,
  Thread = 104,
  List = 112,
  Write = 120,
  AllSignals = 128,
  Signals = 256,
  /** `struct addrinfo` or `struct sockaddr` */
  Given = 384,
  Service = 448,
  Host = 480,
  Size = 1512,
}

/** Calls the function with seven arguments, notes the result and `errno`, writes to the descriptor and closes it. */
const RUN =
  "53 55 4154 4889fb ff7338 ff7338 488b7b08 488b7310 488b5318 488b4b20 4c8b4328 4c8b4b30 ff13 48894340 ff5350 8b00 48894348 " +
  "8b6b60 4c8b6358 89ef 4889e6 ba01000000 ff5378 89ef 41ffd4 59 59 415c 5d 5b c3";
const RUN_ON_ARM64 =
  "fd7bbda9 fd030091 f35301a9 f51300f9 f30300aa 690240a9 610a41a9 631242a9 651a43a9 20013fd6 602200f9 692a40f9 20013fd6 000040b9 " +
  "602600f9 746240b9 752e40f9 693e40f9 e003142a e1030091 220080d2 20013fd6 e003142a a0023fd6 f51340f9 f35341a9 fd7bc3a8 c0035fd6";
const PAGE = isArm64() ? 65536 : 4096;
const AT_A_TIME = 8;
const NAME_REQUIRED = 8n;
const NO_MEMORY = new Found(-10, 0, []);
const TRY_AGAIN = new Found(-3, 0, []);
const encoder = new TextEncoder();
let run: u64 = 0n;

function call(name: string, a: u64, b: u64 = 0n, c: u64 = 0n, d: u64 = 0n): u64 {
  return callLeaf(symbolIn(0n, name), a, b, c, d);
}

function code(): u64 {
  if (run !== 0n) return run;
  const page = call("aligned_alloc", u64(PAGE), u64(PAGE));
  if (page === 0n) return 0n;
  const all = new Uint8Array(128);
  putCode(all, 0, isArm64() ? RUN_ON_ARM64 : RUN);
  foreignView(page, all.length).set(all);
  return low(call("mprotect", page, u64(PAGE), 5n)) === 0 ? (run = page) : 0n;
}

function newJob(name: string): u64 {
  const job = code() === 0n ? 0n : call("calloc", 1n, u64(Job.Size));
  if (job === 0n) return job;
  poke(job, Job.Function, symbolIn(0n, name));
  poke(job, Job.FindErrno, symbolIn(0n, "__errno_location"));
  poke(job, Job.Write, symbolIn(0n, "write"));
  poke(job, Job.Close, symbolIn(0n, "close"));
  poke32(job, Job.Descriptor, 0xffffffff);
  return job;
}

function runHere(job: u64): void {
  poke32(call("__errno_location", 0n), 0, 0);
  callLeaf(run, job, 0n, 0n, 0n);
}

function give(job: u64, words: u64[]): void {
  words.forEach((word, i) => poke(job, Job.Arguments + 8 * i, word));
}

const textAt = (address: u64): Uint8Array => foreignView(address, size(call("strlen", address))).slice();

function addressAt(address: u64): Uint8Array {
  if (address === 0n) return new Uint8Array(0);
  const family = peek8(address);
  return foreignView(address, family === 10 ? 28 : family === 17 ? 20 : family === 2 ? 16 : 2).slice();
}

function outcome(job: u64, isForName: boolean): Found {
  const status = peek32(job, Job.Result) | 0, parts: Uint8Array[] = [];
  const list = status === 0 ? peek(job, Job.List) : 0n;
  for (let info = list; info !== 0n; info = peek(info, 40)) if (peek(info, 24) !== 0n) parts.push(addressAt(peek(info, 24)));
  if (list !== 0n) call("freeaddrinfo", list);
  if (status === 0 && isForName) parts.push(textAt(at(job, Job.Host)), textAt(at(job, Job.Service)));
  const found = new Found(status, peek32(job, Job.Errno) | 0, parts);
  call("free", job);
  return found;
}

class Telling extends Task {
  constructor(
    private readonly seeker: Seeker,
    private readonly found: Found,
  ) {
    super();
  }

  run(): void {
    this.seeker.found(this.found);
  }
}

class Line {
  running = 0;
  readonly waiting: Wait[] = [];
}

const lines = [new Line(), new Line()];

/** For the thread, which has the other end of a pipe */
class Wait extends Watched {
  private readonly keep = new KeepAlive();

  constructor(
    fd: Own<Descriptor>,
    private readonly job: u64,
    private readonly isForName: boolean,
    private readonly seeker: Seeker,
  ) {
    super(fd);
    this.giveTo(null);
    this.keep.giveTo(null);
    this.keep.set(true);
  }

  private get line(): Line {
    return lines[this.isForName ? 1 : 0];
  }

  queue(): void {
    if (this.line.running < AT_A_TIME) this.start();
    else this.line.waiting.push(this);
  }

  private start(): void {
    const job = this.job;
    this.line.running++;
    foreignView(at(job, Job.AllSignals), 128).fill(255);
    call("pthread_sigmask", 2n, at(job, Job.AllSignals), at(job, Job.Signals));
    const hasThread = this.want(Ready.ToRead) === 0 && low(call("pthread_create", at(job, Job.Thread), 0n, run, job)) === 0;
    call("pthread_sigmask", 2n, at(job, Job.Signals), 0n);
    if (hasThread) return void call("pthread_detach", peek(job, Job.Thread));
    runHere(job);
    if (!this.isWatched) this.end();
  }

  ready(events: u32): void {
    preloaded.solitude.seek(() => this.end());
    if (!this.isClosed) this.rest();
  }

  rested(): void {
    this.ready(Ready.ToRead);
  }

  private end(): void {
    this.dispose();
    this.line.running--;
    this.keep.set(false);
    soon(new Telling(this.seeker, outcome(this.job, this.isForName)), null);
    this.line.waiting.shift()?.start();
  }
}

function putAside(job: u64, isForName: boolean, seeker: Seeker): boolean {
  const ends = pipe(0);
  if (typeof ends === "number") return false;
  const [ours, theirs] = ends;
  poke32(job, Job.Descriptor, raised(theirs).release() >>> 0);
  new Wait(raised(ours), job, isForName, seeker).queue();
  return true;
}

function carryOut(job: u64, isForName: boolean, seeker: Seeker | null): Found | null {
  if (job !== 0n && seeker !== null && putAside(job, isForName, seeker)) return null;
  if (job !== 0n) runHere(job);
  const found = job === 0n ? NO_MEMORY : outcome(job, isForName);
  if (seeker === null) return found;
  soon(new Telling(seeker, found), null);
  return null;
}

function isWanted(): boolean {
  try {
    return (getenv("LD_PRELOAD") ?? "") !== "";
  } catch {
    return false;
  }
}

class Libraries extends Preloaded {
  private readonly known = new Map<string, boolean>();

  has(name: string): boolean {
    let isThere = false;
    if (isWanted() && this.known.get(name) !== false) preloaded.solitude.seek(() => void (isThere = this.find(name)));
    return isThere;
  }

  private find(name: string): boolean {
    contact();
    if (!mayBeForeign() || E.foresight.isWanted) return false;
    if (!this.known.has(name)) {
      const libc = callLeaf(symbolIn(0n, "dlopen"), addressOfText("libc.so.6"), 5n, 0n, 0n);
      this.known.set(name, libc !== 0n && symbolIn(0n, name) !== symbolIn(libc, name));
    }
    return this.known.get(name)!;
  }

  addressesOf(host: string, port: u16 | null, hints: i32[], seeker: Seeker | null): Found | null {
    const kept = hints.slice();
    let found: Found | null = TRY_AGAIN;
    preloaded.solitude.seek(() => void (found = this.askForAddresses(host, port, kept, seeker)));
    if (found !== TRY_AGAIN || seeker === null) return found;
    soon(new Telling(seeker, TRY_AGAIN), null);
    return null;
  }

  private askForAddresses(host: string, port: u16 | null, hints: i32[], seeker: Seeker | null): Found | null {
    const job = newJob("getaddrinfo");
    if (job === 0n) return carryOut(job, false, seeker);
    foreignView(at(job, Job.Host), 1024).set(encoder.encode(host).subarray(0, 1024));
    foreignView(at(job, Job.Service), 8).set(encoder.encode(String(port)));
    hints.forEach((hint, i) => poke32(job, Job.Given + 4 * i, hint >>> 0));
    give(job, [at(job, Job.Host), port === null ? 0n : at(job, Job.Service), hints.length === 0 ? 0n : at(job, Job.Given), at(job, Job.List)]);
    return carryOut(job, false, seeker);
  }

  nameOf(address: Uint8Array, seeker: Seeker): void {
    const job = newJob("getnameinfo");
    if (job === 0n) return void carryOut(job, true, seeker);
    foreignView(at(job, Job.Given), 28).set(address.subarray(0, 28));
    give(job, [at(job, Job.Given), u64(address.length), at(job, Job.Host), 1025n, at(job, Job.Service), 32n, NAME_REQUIRED]);
    carryOut(job, true, seeker);
  }

  contentsOf(path: string): Uint8Array | null {
    const found: (Uint8Array | null)[] = [];
    preloaded.solitude.seek(() => void found.push(this.read(path)));
    return found.pop() ?? null;
  }

  private read(path: string): Uint8Array | null {
    const open = symbolIn(0n, "fopen"), read = symbolIn(0n, "fread");
    const file = callLeaf(open, addressOfText(path), addressOfText("re"), 0n, 0n);
    if (file === 0n) return null;
    let all = new Uint8Array(4096), length = 0;
    for (let count = 1; count > 0 && all.length < 1 << 28; length += count) {
      if (length === all.length) {
        const more = new Uint8Array(2 * length);
        more.set(all);
        all = more;
      }
      count = size(callLeaf(read, u64(addressOf(all.subarray(length))), 1n, u64(all.length - length), file));
    }
    const isWhole = low(call("ferror", file)) === 0;
    call("fclose", file);
    return isWhole ? all.slice(0, length) : null;
  }

  eachInterface(use: (name: Uint8Array, flags: u32, address: Uint8Array, mask: Uint8Array) => void): int {
    const job = newJob("getifaddrs");
    if (job === 0n) return -12;
    give(job, [at(job, Job.List)]);
    runHere(job);
    const result = peek32(job, Job.Result) === 0 ? 0 : 0 - peek32(job, Job.Errno), list = result === 0 ? peek(job, Job.List) : 0n;
    call("free", job);
    for (let each = list; each !== 0n; each = peek(each)) {
      use(textAt(peek(each, 8)), peek32(each, 16), addressAt(peek(each, 24)), addressAt(peek(each, 32)));
    }
    if (list !== 0n) call("freeifaddrs", list);
    return result;
  }
}

export function heedPreloaded(): void {
  preloaded.all = new Libraries();
}
