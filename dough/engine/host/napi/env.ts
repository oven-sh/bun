"use dough";
// From napi.h, NapiRef.cpp and the macros of napi.cpp
import { EMPTY, isAsked, isToEnd, u64, weak } from "dough";
import { callForeignWith, foreignView } from "dough/foreign";
import { loop, Owner } from "../../../bun/net/poller.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, realm } from "../../index.ts";
import type { Held, JS } from "../../index.ts";
import { builtin } from "../builtins.ts";
import { decode, Encoding } from "../text.ts";
import { here, Name, Outer, panic, Status } from "./shared.ts";
import { backTo, begin, handleOf, valueOf } from "./handles.ts";
import { allocate, C, DOING, libc, low, numberIn, peek, peek32, poke, poke32, poke8, size } from "./memory.ts";

export const EXPERIMENTAL = 2147483647;
export const AUTO_LENGTH = 0xffffffffffffffffn;

/** Of this isolate */
export const local = { common: 0n as u64, box: 0n as u64, isolate: 0n as u64, isStopped: false, hasCleanedUp: false };

export function textOf(address: u64, length: u64 = AUTO_LENGTH): string {
  return decode(foreignView(address, size(length === AUTO_LENGTH ? libc(local.common, C.Length, address) : length)), Encoding.Utf8);
}

/** It is to be freed. */
export function copied(text: string): u64 {
  const bytes = new TextEncoder().encode(text);
  const made = allocate(local.common, u64(bytes.length + 1));
  foreignView(made, bytes.length).set(bytes);
  return made;
}

export function nodeError(code: string, message: string): JS {
  return E.call2(E.getV(builtin("internal/errors"), "withCode"), undefined, code, message);
}

export function whileDoing<T>(what: string, run: () => T): T {
  const [outer, said] = [peek(local.isolate, DOING), copied(what)];
  poke(local.isolate, DOING, said);
  try {
    return run();
  } finally {
    poke(local.isolate, DOING, outer);
    libc(local.common, C.Free, said);
  }
}

export function abort(message: string, before: string = ""): void {
  process.stderr.write(before);
  panic(local.common, copied(message));
}

/** What keeps a function from doing its work */
export const enum Bar {
  Pending = 1,
  Stopped = 2,
  /** The scripts that are running are being ended. */
  Ending = 4,
  Collecting = 8,
  Gate = Pending | Stopped | Ending,
}

/** It waits for the collector, and if it is bound for the end of the environment as well. */
export abstract class Mourner {
  before: Mourner | null = null;
  after: Mourner | null = null;
  isBound = false;

  abstract collected(): void;
  cleanUp(): void {}
}

class Undertaker extends Loose {
  constructor() {
    super(E.rootShape(null));
    this.flags |= E.O.Callable;
  }

  call(self: JS, args: E.Args): JS {
    return void (args.at(0) as Mourner).collected();
  }
}

let patient: E.Registry | null = null;
let prompt: E.Registry | null = null;

function newRegistry(isPrompt: boolean): E.Registry {
  const made = new E.Registry(E.rootShape(null), new Undertaker(), null);
  made.isPrompt = isPrompt;
  return made;
}

class Hook {
  constructor(
    readonly run: u64,
    readonly data: u64,
    /** 0 if it is not asynchronous */
    readonly handle: u64,
  ) {}
}

export abstract class Tenant {
  abstract evict(): void;
}

const envs: Env[] = [];

export class Env {
  barred: u8 = local.isStopped ? Bar.Stopped : 0;
  status: u8 = Status.Ok;
  private pending: JS = undefined;
  realm: E.Realm = realm;
  /** From there a call takes the short way. */
  direct: E.Realm | null = realm === E.outlasting.realm ? null : realm;
  readonly address: u64 = allocate(local.common, u64(Outer.Size));
  fileName: u64 = 0n;
  externalMemory: u64 = 0n;
  finalizeInstance: u64 = 0n;
  instanceHint: u64 = 0n;
  private hooks: Hook[] = [];
  private lastBound: Mourner | null = null;
  /** Null once it takes no more */
  tenants: Set<Tenant> | null = new Set<Tenant>();
  working = 0;

  constructor(readonly version: i32) {
    poke(this.address, Outer.Owner, here());
    poke(this.address, Outer.Common, local.common);
    poke32(this.address, Outer.Number, envs.push(this) - 1);
  }

  get hasPending(): boolean {
    return (this.barred & Bar.Pending) !== 0;
  }

  get cannotRun(): Status {
    return this.version >= 10 ? Status.CannotRunJs : Status.PendingException;
  }

  schedule(thrown: JS): void {
    this.pending = thrown;
    this.barred |= Bar.Pending;
  }

  /** Undefined if there is none */
  takePending(): JS {
    const thrown = this.pending;
    this.pending = undefined;
    this.barred &= ~Bar.Pending;
    return thrown;
  }

  caught(thrown: JS): void {
    if (E.ending.isOn) this.barred |= Bar.Ending;
    else if (!this.hasPending) this.schedule(thrown);
  }

  /** Why what is kept out by `gate` cannot be done */
  refusal(gate: u8): Status {
    if ((gate & Bar.Ending) !== 0 && isAsked() && (isToEnd() || E.ending.watch !== null)) E.attempt(E.lookUp, thrown => this.caught(thrown));
    const bars = this.barred & gate;
    if ((bars & Bar.Pending) !== 0) return Status.PendingException;
    if ((bars & (Bar.Stopped | Bar.Ending)) !== 0) return this.cannotRun;
    if (bars !== 0) {
      abort(
        "A Node-API function that may affect GC state was called from a finalizer during garbage collection",
        "FATAL ERROR: Finalizer is calling a function that may affect GC state.\n" +
          "The finalizers are run directly from GC and must not affect GC state.\n" +
          "Use `node_api_post_finalizer` from inside of the finalizer to work around this issue.\n" +
          "It schedules the call as a new task in the event loop.\n",
      );
    }
    return Status.Ok;
  }

  /** When the addon has returned */
  surface(): void {
    "use noinline";
    const isEnding = (this.barred & Bar.Ending) !== 0 && E.ending.isOn;
    this.barred &= ~Bar.Ending;
    if (isEnding) this.takePending();
    if (isEnding) throw null;
    if (this.hasPending) throw this.takePending();
  }

  get needsOtherHost(): boolean {
    return (this.direct === null) !== (E.outlasting.other !== null);
  }

  /** From the loop, in a scope of its own */
  callBack(f: u64, a: u64, b: u64, c: u64, d: u64): void {
    const [mark, before, wasLasting] = [begin(), realm, E.outlasting.other !== null];
    E.setRealm(this.realm);
    E.turnTo(this.direct === null);
    callForeignWith(f, a, b, c, d);
    E.turnTo(wasLasting);
    E.setRealm(before);
    backTo(mark);
  }

  report(): void {
    E.attempt(
      () => this.surface(),
      thrown => E.host.report(thrown),
    );
  }

  finalize(f: u64, data: u64, hint: u64): void {
    if (f === 0n) return;
    this.callBack(f, this.address, data, hint, 0n);
    this.report();
  }

  /** What `data` belongs to has been collected. */
  finalizeCollected(f: u64, data: u64, hint: u64): void {
    if (local.hasCleanedUp) return;
    if (this.version !== EXPERIMENTAL) return this.finalize(f, data, hint);
    const was = this.barred & Bar.Collecting;
    this.barred |= Bar.Collecting;
    this.finalize(f, data, hint);
    this.barred = (this.barred & ~Bar.Collecting) | was;
  }

  /** `body` completes what `owner` has begun. It does not throw. */
  onBehalf(owner: Owner | null, body: () => void): void {
    if (loop.owners === null) return body();
    const [was, context] = [this.barred & Bar.Stopped, E.asyncContext.current];
    this.barred = (this.barred & ~Bar.Stopped) | (loop.owners.enter(owner) && !local.isStopped ? 0 : Bar.Stopped);
    body();
    E.asyncContext.current = context;
    this.barred = (this.barred & ~Bar.Stopped) | was;
  }

  whenCollected(target: Held | string, then: Mourner): Weak<Held | string> {
    return (this.version === EXPERIMENTAL ? (prompt ??= newRegistry(true)) : (patient ??= newRegistry(false))).register(target, then, undefined);
  }

  bind(it: Mourner): void {
    const last = this.lastBound;
    if (last !== null) last.after = it;
    it.before = last;
    it.isBound = true;
    this.lastBound = it;
  }

  unbind(it: Mourner): void {
    if (!it.isBound) return;
    const { before, after } = it;
    if (before !== null) before.after = after;
    if (after !== null) after.before = before;
    else this.lastBound = before;
    it.before = it.after = null;
    it.isBound = false;
  }

  addHook(run: u64, data: u64, isAsync: boolean): u64 {
    if (this.hooks.some(h => h.run === run && h.data === data && (h.handle !== 0n) === isAsync)) {
      abort("Aborted", "ASSERTION FAILED: Attempted to add a duplicate " + (isAsync ? "async " : "") + "NAPI environment cleanup hook\n");
    }
    const handle = isAsync ? allocate(local.common, 8n) : 0n;
    if (isAsync) poke(handle, 0, this.address);
    this.hooks.push(new Hook(run, data, handle));
    return handle;
  }

  removeHook(run: u64, data: u64, handle: u64): void {
    this.hooks = this.hooks.filter(h => h.handle !== handle || (handle === 0n && (h.run !== run || h.data !== data)));
  }

  private drainHooks(): void {
    while (this.hooks.length > 0) {
      for (const hook of this.hooks.slice().reverse()) {
        if (!this.hooks.includes(hook)) continue;
        this.hooks = this.hooks.filter(h => h !== hook);
        if (hook.handle === 0n) this.callBack(hook.run, hook.data, 0n, 0n, 0n);
        else this.callBack(hook.run, hook.handle, hook.data, 0n, 0n);
        this.takePending();
      }
    }
  }

  /** False if the finalizers have to wait for work that other threads do */
  cleanUp(): boolean {
    this.takePending();
    this.drainHooks();
    const tenants = this.tenants;
    this.tenants = null;
    if (tenants !== null) for (const tenant of tenants) tenant.evict();
    this.drainHooks();
    this.takePending();
    if (this.working === 0) this.finalizeAll();
    return this.working === 0;
  }

  finalizeAll(): void {
    this.takePending();
    for (let it = this.lastBound; it !== null; it = this.lastBound) {
      this.unbind(it);
      it.cleanUp();
      this.takePending();
    }
    if (this.finalizeInstance !== 0n) this.callBack(this.finalizeInstance, this.address, peek(this.address, Outer.InstanceData), this.instanceHint, 0n);
    this.finalizeInstance = 0n;
    poke(this.address, Outer.InstanceData, 0n);
    this.takePending();
  }
}

/** What does not wait for the loop is finalized with the heap. */
export function finalizeLiving(): void {
  prompt?.cleanAll(() => {});
}

export function allEnvs(): Env[] {
  return envs.slice();
}

export function envAt(address: u64): Env | null {
  return address === 0n || peek(address, Outer.Owner) !== here() ? null : (envs.at(peek32(address, Outer.Number)) ?? null);
}

// ── what waits for the collector ──

export class Finalizer extends Mourner {
  constructor(
    private readonly env: Env,
    private readonly f: u64,
    private readonly data: u64,
    private readonly hint: u64,
  ) {
    super();
  }

  collected(): void {
    this.env.finalizeCollected(this.f, this.data, this.hint);
  }
}

const refs: (Ref | null)[] = [null];
const unused: u32[] = [];

export class Ref extends Mourner {
  count: u32 = 0;
  private strong: JS | Empty = EMPTY;
  private cell: Weak<Held | string> | null = null;
  private isEternal = false;
  private number: u32 = 0;

  constructor(
    private readonly env: Env,
    public finalizer: u64,
    readonly data: u64,
    private readonly hint: u64,
  ) {
    super();
  }

  static to(env: Env, v: JS, count: u32): Ref {
    const made = new Ref(env, 0n, 0n, 0n);
    made.isEternal = v instanceof E.JSSymbol && v.isRegistered;
    made.strong = v;
    made.count = count;
    if (count === 0) made.weaken();
    return made;
  }

  /** The finalizer is called when `target` is collected. */
  watch(target: JSObject): void {
    this.cell = this.env.whenCollected(target, this);
  }

  /** The addon has to delete it. */
  handOut(): u64 {
    this.number = unused.pop() ?? refs.push(null) - 1;
    refs[this.number] = this;
    return u64(this.number) << 4n;
  }

  private weaken(): void {
    const v = this.strong;
    if (this.isEternal) return;
    this.strong = EMPTY;
    if (this.cell !== null || v === EMPTY || !E.canBeHeldWeakly(v)) return;
    this.cell = weak<Held | string>(1);
    this.cell[0] = v;
  }

  value(): JS | Empty {
    return this.count > 0 || this.isEternal ? this.strong : (this.cell?.[0] ?? EMPTY);
  }

  ref(): void {
    const v = this.value();
    if (v === EMPTY) return;
    this.strong = v;
    this.count = (this.count + 1) >>> 0;
  }

  unref(): void {
    if (--this.count === 0) this.weaken();
  }

  delete(): void {
    this.env.unbind(this);
    this.finalizer = 0n;
    this.strong = EMPTY;
    if (refs[this.number] !== this) return;
    refs[this.number] = null;
    unused.push(this.number);
  }

  private takeFinalizer(): u64 {
    const f = this.finalizer;
    this.finalizer = 0n;
    return f;
  }

  collected(): void {
    if (this.number === 0) this.env.unbind(this);
    this.env.finalizeCollected(this.takeFinalizer(), this.data, this.hint);
  }

  cleanUp(): void {
    const f = this.takeFinalizer();
    if (f !== 0n) this.env.callBack(f, this.env.address, this.data, this.hint, 0n);
  }
}

export function refAt(handle: u64): Ref | null {
  return refs.at(low(handle >> 4n)) ?? null;
}

// ── the table of functions ──

export type Handler = (env: Env, a: u64, b: u64, c: u64, d: u64, e: u64, float: raw64, rest: raw64) => Status;

class Row {
  constructor(
    readonly name: string,
    readonly gate: u8,
    readonly run: Handler,
    /** If it throws */
    readonly failure: Status,
  ) {}
}

const rows: Row[] = [];

export function define(name: string, gate: u8, run: Own<Handler>, failure: Status = Status.PendingException): void {
  rows.push(new Row(name, gate, run, failure));
}

/** They get the numbers from `first` on. */
export function renumber(names: string[], first: u32): void {
  names.forEach((name, i) => {
    const [to, from] = [first - Name.OfIsolate + i, rows.findIndex(row => row.name === name)];
    const row = rows[from];
    rows[from] = rows[to];
    rows[to] = row;
  });
}

export function namesOfRows(): string[] {
  return rows.map(row => row.name);
}

let latest: Env | null = null;

export function latestEnv(): Env | null {
  "use inline";
  return latest;
}

function other(address: u64): Env | null {
  "use noinline";
  return (latest = envAt(address));
}

export function answer(address: u64, a: u64, b: u64, c: u64, d: u64, e: u64, float: raw64, rest: raw64): u64 {
  "use noinline";
  const row = rows[numberIn(rest) - Name.OfIsolate];
  const env = latest?.address === address ? latest : other(address);
  if (env === null) return u64(address === 0n ? Status.InvalidArg : Status.GenericFailure);
  const refusal = (env.barred & row.gate) === 0 && !isAsked() ? Status.Ok : env.refusal(row.gate);
  if (refusal !== Status.Ok) return u64((env.status = refusal));
  const status = E.attempt<Status>(
    () => row.run(env, a, b, c, d, e, float, rest),
    thrown => (env.caught(thrown), row.failure),
  );
  return u64((env.status = status));
}

// ── for the functions ──

export function give(result: u64, v: JS): Status {
  poke(result, 0, handleOf(v));
  return Status.Ok;
}

export function giveWord(result: u64, word: u64): Status {
  if (result !== 0n) poke(result, 0, word);
  return Status.Ok;
}

export function tell(result: u64, yes: boolean): Status {
  if (result !== 0n) poke8(result, 0, yes ? 1 : 0);
  return Status.Ok;
}

/** Null, with an exception pending, if there is no way to make an object of it */
export function objectOf(env: Env, handle: u64): JSObject | null {
  "use inline";
  const v = valueOf(handle);
  return v instanceof JSObject ? v : wrapperOf(env, v);
}

function wrapperOf(env: Env, v: JS): JSObject | null {
  "use noinline";
  return E.attempt<JSObject | null>(
    () => E.toObject(v),
    thrown => (env.caught(thrown), null),
  );
}

export function valuesAt(address: u64, count: u64): JS[] {
  const all: JS[] = [];
  for (let i = 0; i < low(count); i++) all.push(valueOf(peek(address, i * 8)));
  return all;
}
