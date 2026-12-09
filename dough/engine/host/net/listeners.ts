"use dough";
import { imagination } from "../../../bun/net/imagined.ts";
import { isLoaded } from "../builtins.ts";
import { rehearse, Show, Speaks } from "../rehearsal/shows.ts";
import { sys } from "dough";
import type { Errno } from "dough";
import { unlinkSync } from "../../../bun/sys/fs.ts";
import { isOfLookUp, NOT_FOUND } from "../../../bun/dns/at-once.ts";
import { Family } from "../../../bun/net/address.ts";
import { Acceptor, Listener, ListenOptions } from "../../../bun/net/listener.ts";
import { claim, currentOwner, KeepAlive } from "../../../bun/net/poller.ts";
import type { Possession } from "../../../bun/net/poller.ts";
import { Socket } from "../../../bun/net/socket.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { checkpoint } from "../loop.ts";
import { expose, invalidArgument } from "../system.ts";
import { translated } from "../translated.ts";
import { lookUpError } from "./fetch-call.ts";
import { ServerObject } from "./serve.ts";
import { Native, newError, refuse, systemError } from "./shared.ts";
import { SocketOptions } from "./socket-handlers.ts";
import { adopt, SocketObject } from "./sockets.ts";
import { SecureContext, Security } from "./tls-options.ts";
import { eachGlobal, former } from "../renewal.ts";

let listenerShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(listenerShape, (listenerShape = it)), () => E.NO_SHAPE);

export function removeSocketFile(path: string): void {
  if (path === "" || path.startsWith("\0")) return;
  try {
    unlinkSync(path);
  } catch {}
}

class Door extends Acceptor {
  constructor(private readonly owner: ListenerObject) {
    super();
  }

  accepted(socket: Socket): void {
    this.owner.accepted(socket);
  }
}

function open(options: SocketOptions): Listener | Errno {
  const how = new ListenOptions();
  how.reusesPort = options.reusesPort && !options.isExclusive;
  how.isOnly6 = options.isOnly6;
  if (options.unix !== "") return Listener.unix(options.unix, how);
  if (options.hostname !== "") return options.hostname.startsWith("[") ? NOT_FOUND : Listener.tcp(options.hostname, options.port, how);
  return listenOn(options.fd);
}

const type = new Uint8Array(4);

/** If it fails, the descriptor is as it was. */
export function listenOn(number: i32): Listener | Errno {
  const copy = sys.duplicate(number, 1030, 3);
  if (typeof copy === "number") return copy;
  using trial = copy;
  const result = sys.getOption(trial, 1, 3, type) || (type[0] === 1 ? sys.listen(trial, 511) : -22);
  if (result < 0) return Math.min(result, -1);
  const fd = adopt(number);
  return typeof fd === "number" ? fd : Listener.of(fd);
}

/** `message` can be left out. */
export function listenError(error: int, hostname: string, port: int, unix: string, message: string): JSObject {
  if (isOfLookUp(error)) return lookUpError(realm.errorProto, hostname, error);
  const e = systemError(error, "listen", unix);
  if (message !== "") e.setProp("message", message);
  if (hostname + unix !== "") e.create("address", hostname || unix);
  if (port >= 0) e.create("port", port);
  return e;
}

function failure({ hostname, port, unix }: SocketOptions, error: int): JSObject {
  return listenError(error, hostname, hostname === "" ? -1 : port, unix, "Failed to listen at " + (hostname || unix));
}

/** Under `--hot`, by address */
const kept = new Map<string, ListenerObject>();

export class ListenerObject extends Loose {
  data: JS;
  listener: Listener | null;
  /** For the names that clients can ask for */
  readonly named: Security[] = [];
  private readonly sockets = new Set<SocketObject>();
  private readonly keep = new KeepAlive();
  private claim: Possession | null = null;
  private hotKey = "";
  private hotRun: int = translated.hotRun;

  constructor(
    readonly options: SocketOptions,
    listener: Listener,
  ) {
    super(listenerShape);
    this.data = options.data;
    this.listener = listener;
    options.port = listener.address()?.port ?? 0;
    listener.acceptor = new Door(this);
    listener.acceptsPaused = options.pausesOnConnect && options.security === null;
    this.keep.set(true);
    this.claim = claim(() => this.stop(true));
    if (imagination.invites) rehearse(new Show(listener, options.security !== null, Speaks.Unknown, isLoaded("http2"), [options.data]));
  }

  accepted(socket: Socket): void {
    const made = new SocketObject(this.options.security !== null);
    this.sockets.add(made);
    made.accept(socket, this);
    checkpoint();
  }

  forget(socket: SocketObject): void {
    this.sockets.delete(socket);
    if (this.listener === null && this.sockets.size === 0) this.letGo();
  }

  private letGo(): void {
    this.data = undefined;
    this.named.length = 0;
  }

  replace(old: SocketObject, now: SocketObject): void {
    this.sockets.delete(old);
    this.sockets.add(now);
  }

  stop(closesAll: boolean): void {
    const listener = this.listener;
    this.listener = null;
    if (listener !== null) kept.delete(this.hotKey);
    if (listener !== null) removeSocketFile(this.options.unix);
    this.keep.set(false);
    this.claim?.delist();
    listener?.close();
    this.options.security?.retire();
    this.options.security = null;
    if (this.sockets.size === 0) this.letGo();
    if (closesAll) for (const s of [...this.sockets].reverse()) s.closeWithListener();
  }

  reference(yes: boolean): void {
    this.keep.set(yes && this.listener !== null);
  }

  keepAs(key: string): void {
    if (key !== "") kept.set((this.hotKey = key), this);
  }

  /** Whether it goes on for a later run that listens on its address. If not, the address is free. */
  isTakenOver(by: SocketOptions): boolean {
    if (this.hotRun === translated.hotRun) return false;
    const now = this.options;
    now.handlers.become(by.handlers);
    const isAlike = now.isExclusive === by.isExclusive && now.isOnly6 === by.isOnly6 && now.pausesOnConnect === by.pausesOnConnect;
    const isPlain = now.security === null && by.security === null && now.allowsHalfOpen === by.allowsHalfOpen;
    if (!isAlike || !isPlain || (this.claim?.ownedBy ?? null) !== currentOwner()) return this.stop(false), false;
    this.data = by.data;
    this.hotRun = translated.hotRun;
    return true;
  }

  reload(options: JS): void {
    if (this.listener === null && this.sockets.size === 0) throw newError("Listener is closed");
    if (!(options instanceof JSObject)) refuse("listener.reload() expects an options object");
    this.options.handlers.reload(options, 'Expected "socket" object');
  }

  describeIn(out: JS): void {
    const address = this.listener?.address();
    if (address == null) return;
    if (!(out instanceof JSObject)) refuse("getsockname() expects an object to fill in");
    if (address.family === Family.Unix) return;
    out.set("address", address.ip, out);
    out.set("family", address.family === Family.V6 ? "IPv6" : "IPv4", out);
    out.set("port", address.port, out);
  }
}

function hotKey(o: SocketOptions): string {
  if (translated.hotRun < 0 || !o.hasUsualTimeout || o.reusesPort || o.fd >= 0 || (o.unix === "" && o.port === 0)) return "";
  return o.unix || o.hostname + ":" + o.port;
}

function listen(given: JS): JS {
  if (!(given instanceof JSObject)) refuse("Bun.listen() expects an options object");
  const options = new SocketOptions(given, true);
  options.security?.settle();
  const key = hotKey(options), before = kept.get(key);
  if (before?.isTakenOver(options) === true) return before;
  const listener = open(options);
  if (typeof listener === "number") throw failure(options, listener);
  const made = new ListenerObject(options, listener);
  made.keepAs(key);
  return made;
}

export function defineListeners(into: JSObject): void {
  const c = new Native<ListenerObject>("Listener", v => (v instanceof ListenerObject ? v : null));
  c.field("data", l => l.data, (l, v) => void (l.data = v));
  c.getter("fd", l => l.listener?.descriptor()?.number ?? -1);
  c.method("getsockname", 1, (l, args) => void l.describeIn(args.at(0)));
  c.getter("hostname", l => l.options.hostname || undefined);
  c.getter("port", l => (l.options.hostname === "" ? undefined : l.options.port));
  c.method("ref", 0, l => void l.reference(true));
  c.method("reload", 1, (l, args) => void l.reload(args.at(0)));
  c.method("stop", 1, (l, args) => void l.stop(args.at(0) === true));
  c.getter("unix", l => l.options.unix || undefined);
  c.method("unref", 0, l => void l.reference(false));
  c.disposes(self => void (self instanceof ListenerObject && self.stop(true)));
  listenerShape = c.seal();
  expose(into, "addServerName", 3, (self, args) => {
    const to = args.at(0), name = E.toStr(args.at(1)), context = args.at(2);
    if (!(context instanceof SecureContext)) invalidArgument("context", "an instance of SecureContext", context);
    const all = to instanceof ListenerObject ? to.named : to instanceof ServerObject ? to.config.security : null;
    const named = context.security.copy();
    named.serverName = name;
    named.hasOwnPolicy = false;
    return void (name.includes("\0") || all?.push(named));
  });
  expose(into, "setSecureContext", 2, (self, args) => {
    const to = args.at(0), context = args.at(1);
    if (!(context instanceof SecureContext)) invalidArgument("context", "an instance of SecureContext", context);
    if (to instanceof ListenerObject) to.options.security = to.options.security?.replacedBy(context.security) ?? null;
    else if (to instanceof ServerObject && to.config.security.length > 0) to.config.security[0] = context.security.copy();
    return undefined;
  });
  expose(into, "listen", 1, (self, args) => listen(args.at(0)));
}
