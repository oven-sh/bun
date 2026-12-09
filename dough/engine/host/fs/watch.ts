"use dough";
// fs.watch and fs.watchFile. Paths have a unit for each byte in here.
import { isMainThread } from "node:worker_threads";
import { errorOf, findStopByte, latin1, load32, Path, sys } from "dough";
import { claim, KeepAlive, loop, Ready, soon, Task, Watched } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { basename, resolve } from "../../../bun/path/strings.ts";
import * as Disk from "../../../bun/sys/disk.ts";
import { errand, Op } from "../../../bun/sys/errands.ts";
import type { Errand } from "../../../bun/sys/errands.ts";
import { Client, runHere } from "../../../bun/sys/pool.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Manner, start } from "../disk-later.ts";
import { Alarm, mayBeHeardOf } from "../loop.ts";
import { Handler, Native, option, quietly, refuse } from "../net/shared.ts";
import { systemError } from "../system.ts";
import { Encoding } from "../text.ts";
import { booleanOption, truthyOption } from "../validators.ts";
import { OnAbort, SignalObject } from "../web/signals.ts";
import { encodingOf, fail, named, Request, shown } from "./request.ts";
import { facts, stats } from "./stats.ts";
import { eachGlobal, former } from "../renewal.ts";

/** Without it the kernel clears the mask before it sets it again, and events are lost in between. */
const ADDED = 0x20000000;
const OF_FILE = ADDED | 0xc06;
const OF_DIRECTORY = ADDED | 0x1000fc6;
const RENAMES = 0xfc0;
const ARRIVES = 0x180;
const OVERFLOW = 0x4000;
const IGNORED = 0x8000;
const IS_DIRECTORY = 0x40000000;

function report(thrown: JS): JS {
  E.host.report(thrown);
  return undefined;
}

function inBytes<T>(body: () => T): T {
  Disk.spelling.isInBytes = true;
  const result = body();
  Disk.spelling.isInBytes = false;
  return result;
}

function below(path: string, name: string): string {
  return path === "" ? name : name === "" ? path : path.endsWith("/") ? path + name : path + "/" + name;
}

/** A directory comes before what is in it. */
function walk(root: string, place: string, visit: (place: string, isFile: boolean) => void): void {
  const pending = [place];
  const areFiles = [false];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const isFile = areFiles.pop()!;
    if (next !== place) visit(next, isFile);
    if (isFile) continue;
    const found = Disk.toList(below(root, next), [""]);
    inBytes(() => Disk.list(found, false, 1));
    for (let i = found.names.length - 1; i >= 0; i--) pending.push(below(next, found.names[i])), areFiles.push(found.kinds[i] !== Disk.Kind.Directory);
  }
}

class Owner {
  constructor(
    readonly watcher: Watcher,
    public place: string,
  ) {}
}

class Notices extends Watched {
  private readonly owners = new Map<i32, Owner[]>();
  private readonly room = new Uint8Array(65536);

  add(watcher: Watcher, place: string): int {
    const fd = this.descriptor();
    const path = Path.of(below(watcher.path, place), true);
    if (fd === null || path === null) return -9;
    const watch = sys.watch(fd, path, watcher.isFile ? OF_FILE : OF_DIRECTORY);
    if (watch < 0) return place !== "" && (watch === -2 || watch === -20) ? 0 : watch;
    if (!this.owners.has(watch)) this.owners.set(watch, []);
    const owners = this.owners.get(watch)!;
    const known = owners.find(o => o.watcher === watcher);
    if (known !== undefined) known.place = place;
    else owners.push(new Owner(watcher, place)), watcher.watches.push(watch);
    return 0;
  }

  /** Of the failures, the first one is told. */
  addTree(watcher: Watcher, place: string, isNew: boolean): void {
    let hasFailed = false;
    const add = (at: string): void => {
      const result = this.add(watcher, at);
      if (result < 0 && !hasFailed) watcher.later("error", systemError(errorOf(result, "watch", shown(below(watcher.path, at), true))));
      hasFailed ||= result < 0;
    };
    if (isNew) add(place);
    walk(watcher.path, place, (at, isFile) => {
      if (!isFile) add(at);
      if (isNew) watcher.note("rename", at);
    });
  }

  remove(watcher: Watcher): void {
    const fd = this.descriptor();
    for (const watch of watcher.watches.splice(0)) {
      const others = this.owners.get(watch)?.filter(o => o.watcher !== watcher) ?? [];
      if (others.length > 0) this.owners.set(watch, others);
      else if (this.letGo(watch) && fd !== null) sys.unwatch(fd, watch);
    }
  }

  /** A map holds on for a while to an array that is deleted from it. */
  private letGo(watch: i32): boolean {
    this.owners.get(watch)?.splice(0);
    return this.owners.delete(watch);
  }

  close(): void {
    if (this.isWatched) loop.bystanders--;
    this.dispose();
  }

  private forget(watch: i32): void {
    for (const { watcher, place } of this.owners.get(watch)?.slice() ?? []) {
      if (place === "" && (watcher.isFile || !watcher.goesDown)) watcher.laterWithName("rename", basename(false, watcher.path));
      watcher.watches = watcher.watches.filter(other => other !== watch);
    }
    this.letGo(watch);
  }

  private notice(watch: i32, what: u32, name: string): void {
    if ((what & OVERFLOW) !== 0) return watchers.forEach(watcher => watcher.later("change", null));
    if ((what & IGNORED) !== 0) return this.forget(watch);
    for (const { watcher, place } of this.owners.get(watch)?.slice() ?? []) {
      const isItself = watcher.isFile || (place === "" && name === "" && !watcher.goesDown);
      const at = isItself ? basename(false, watcher.path) : below(place, name);
      watcher.note((what & RENAMES) !== 0 ? "rename" : "change", at);
      if (watcher.goesDown && (what & IS_DIRECTORY) !== 0 && (what & ARRIVES) !== 0 && name !== "") this.addTree(watcher, at, true);
    }
  }

  private read(): int {
    const fd = this.descriptor();
    return fd === null ? 0 : sys.read(fd, this.room);
  }

  ready(events: u32): void {
    quietly(() => this.noticeAll());
  }

  private noticeAll(): void {
    const room = this.room;
    const n = this.read();
    for (let at = 0; at + 16 <= n; at += 16 + load32(room, at + 12)) {
      const name = load32(room, at + 12) === 0 ? "" : latin1(room.subarray(at + 16, findStopByte(room, at + 16, 0, 0, 1)));
      this.notice(load32(room, at) | 0, load32(room, at + 4), name);
    }
  }
}

let notices: Notices | null = null;
const watchers = new Set<Watcher>();
mayBeHeardOf.push(() => watchers.size > 0);

function openNotices(): Notices | int {
  if (notices !== null) return notices;
  const fd = sys.newWatcher(0o4000);
  if (typeof fd === "number") return fd;
  const made = new Notices(fd);
  made.giveTo(null);
  if (made.want(Ready.ToRead) === 0) loop.bystanders++;
  return (notices = made);
}

class Notice extends Task {
  constructor(
    private readonly to: Watcher,
    private readonly type: string,
    private readonly value: JS,
  ) {
    super();
  }

  run(): void {
    if (this.type === "abort") quietly(() => this.to.abort(this.value));
    else if (!this.to.isClosed) this.to.tell(this.type, this.value);
  }
}

class Watcher extends Loose {
  path = "";
  isFile = false;
  isClosed = false;
  watches: i32[] = [];
  readonly keeper = new KeepAlive();
  private readonly onAbort = new OnAbort(reason => this.abort(reason));
  private lastType = "";
  private lastName = "";
  private lastTime: number = 0;
  private claim: Possession | null = null;

  constructor(
    private readonly listener: Handler,
    readonly goesDown: boolean,
    private readonly encoding: int,
    private readonly signal: SignalObject | null,
  ) {
    super(watcherShape);
  }

  tell(type: string, value: JS): void {
    this.listener.call(realm.global, type, value, undefined, 2, report);
  }

  later(type: string, value: JS): void {
    soon(new Notice(this, type, value));
  }

  laterWithName(type: string, name: string): void {
    this.later(type, name === "" ? undefined : named(name, true, this.encoding));
  }

  /** Not twice in a moment */
  note(type: string, name: string): void {
    const now = Date.now();
    if (now - this.lastTime <= 1 && type === this.lastType && name === this.lastName) return;
    this.lastTime = now;
    this.lastType = type;
    this.lastName = name;
    this.laterWithName(type, name);
  }

  private find(path: string): int {
    const mode = Disk.modeAt(path, true);
    if (mode < 0) return mode;
    const real = Disk.realPath(path);
    this.isFile = !Disk.isDirectory(mode);
    this.path = typeof real === "string" ? real : path;
    return 0;
  }

  begin(path: string): int {
    const signal = this.signal;
    if (signal !== null && signal.isAborted) return this.later("abort", signal.reason), 0;
    const all = openNotices();
    if (typeof all === "number") return all;
    watchers.add(this);
    this.claim = claim(() => this.detach());
    const result = inBytes(() => this.find(path)) || all.add(this, "");
    if (result < 0) return this.detach(), result;
    if (this.goesDown && !this.isFile) all.addTree(this, "", false);
    signal?.follow(this.onAbort);
    return 0;
  }

  private detach(): void {
    this.isClosed = true;
    this.keeper.set(false);
    this.claim?.delist();
    this.signal?.unfollow(this.onAbort);
    notices?.remove(this);
    if (!watchers.delete(this) || watchers.size > 0 || isMainThread) return;
    watchers.clear();
    notices?.close();
    notices = null;
  }

  abort(reason: JS): void {
    if (this.isClosed) return;
    this.listener.call(realm.global, "error", reason, true, 3, report);
    this.close();
  }

  close(): void {
    if (this.isClosed) return;
    this.detach();
    this.tell("close", undefined);
  }
}

let watcherShape = E.NO_SHAPE;
let pollerShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(watcherShape, (watcherShape = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(pollerShape, (pollerShape = it)), () => E.NO_SHAPE);

function defineClasses(): void {
  const watcher = new Native<Watcher>("FSWatcher", v => (v instanceof Watcher ? v : null));
  watcher.method("close", 0, self => void self.close());
  watcher.method("ref", 0, self => void self.keeper.set(!self.isClosed));
  watcher.method("unref", 0, self => void self.keeper.set(false));
  watcherShape = watcher.seal();
  const poller = new Native<Poller>("StatWatcher", v => (v instanceof Poller ? v : null));
  poller.method("close", 0, self => void self.close());
  poller.method("ref", 0, self => void self.keeper.set(!self.isClosed));
  poller.method("unref", 0, self => void self.keeper.set(false));
  pollerShape = poller.seal();
}

/** Absolute, and in bytes */
function placeToWatch(r: Request, given: string): string {
  const e = errand(Op.Describe, "watch", given);
  e.text = resolve(false, 0, () => "");
  r.wantsBytes = true;
  r.spell(e);
  const parts = [e.text, e.path.startsWith("file://") ? e.path.slice(7) : e.path];
  const path = resolve(false, 2, i => parts[i]);
  return parts[1].endsWith("/") && !path.endsWith("/") ? path + "/" : path;
}

function flag(options: JSObject, name: Atom, otherwise: boolean): boolean {
  const v = truthyOption(options, name);
  return v === undefined ? otherwise : typeof v === "boolean" ? v : refuse(name + " must be a boolean");
}

export function watch(r: Request): JS {
  const given = r.pathIfAny(0) ?? refuse("filename must be a string or TypedArray");
  const options = r.at(1);
  if (!(options instanceof JSObject)) refuse('Expected "listener" callback' + (r.args.length > 1 ? " to be a function" : ""));
  const keepsAlive = flag(options, "persistent", true);
  flag(options, "verbose", false);
  const encoding = encodingOf(option(options, "encoding"), Encoding.Utf8);
  const goesDown = flag(options, "recursive", false);
  const signal = truthyOption(options, "signal");
  if (signal !== undefined && !(signal instanceof SignalObject)) refuse("signal is not of type AbortSignal");
  if (!E.isCallable(r.at(2))) refuse('Expected "listener" callback' + (r.args.length > 2 ? " to be a function" : ""));
  if (watcherShape === E.NO_SHAPE) defineClasses();
  const path = placeToWatch(r, given);
  const watcher = new Watcher(new Handler(r.at(2)), goesDown, encoding, signal instanceof SignalObject ? signal : null);
  const result = path.length >= 4096 ? -36 : watcher.begin(path);
  if (result < 0) fail(result, "watch", given);
  watcher.keeper.set(keepsAlive);
  return watcher;
}

class Look extends Client {
  constructor(private readonly by: Poller) {
    super();
  }

  done(e: Own<Errand>): void {
    quietly(() => this.by.saw(e));
  }
}

class NextLook extends Alarm {
  constructor(private readonly by: Poller) {
    super();
  }

  ring(): void {
    this.by.look();
  }
}

/** All but the time of the last access */
const COMPARED = [2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15, 16, 17];

class Poller extends Loose {
  isClosed = false;
  readonly keeper = new KeepAlive();
  private readonly last = new BigInt64Array(32);
  private shown: JS = undefined;

  constructor(
    private readonly listener: Handler,
    private readonly path: string,
    private readonly isBig: boolean,
    private readonly interval: int,
  ) {
    super(pollerShape);
  }

  look(): void {
    if (this.isClosed) return;
    const e = errand(Op.Describe, "stat", this.path);
    e.isInBytes = true;
    if (this.shown === undefined) runHere(e, new Look(this));
    else start(e, Manner.Briefly, new Look(this));
  }

  saw(e: Errand): void {
    if (this.isClosed) return;
    new NextLook(this).set(this.interval);
    facts.set(e.result < 0 ? new BigInt64Array(32) : e.facts.subarray(0, 32));
    const before = this.shown;
    if (before !== undefined && facts[0] >> 32n === this.last[0] >> 32n && COMPARED.every(i => facts[i] === this.last[i])) return;
    this.last.set(facts);
    this.shown = stats(this.isBig);
    if (before !== undefined || e.result < 0) this.listener.call(undefined, this.shown, before ?? this.shown, undefined, 2, report);
  }

  close(): void {
    this.isClosed = true;
    this.keeper.set(false);
  }
}

export function watchFile(r: Request): JS {
  const given = r.pathIfAny(0) ?? refuse("filename must be a string or TypedArray");
  const options = r.at(1);
  const keepsAlive = !(options instanceof JSObject) || booleanOption(options, "persistent", true);
  const isBig = options instanceof JSObject && booleanOption(options, "bigint", false);
  const interval = options instanceof JSObject ? option(options, "interval") : undefined;
  if (interval !== undefined && typeof interval !== "number") refuse("interval must be a number");
  if (!E.isCallable(r.at(2))) refuse('Expected "listener" callback');
  if (pollerShape === E.NO_SHAPE) defineClasses();
  const poller = new Poller(new Handler(r.at(2)), placeToWatch(r, given), isBig, Math.max(E.toInt32(interval ?? 5007), 5));
  poller.keeper.set(keepsAlive);
  poller.look();
  return poller;
}
