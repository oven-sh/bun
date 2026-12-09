"use dough";
"use on demand";
import { atom } from "dough";
import * as E from "../../index.ts";
import { JSObject, JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Members } from "./members.ts";
import { Handler, newError, option, refuse } from "./shared.ts";
import { Security, securityFrom, usualSecurity } from "./tls-options.ts";
import { Outline } from "../../../bun/http/url.ts";

const BINARY_TYPES = ["arraybuffer", "buffer", "uint8array", "ArrayBuffer", "Buffer", "Uint8Array"];
const NAMES = "open close error data drain handshake end connectError timeout session keylog serverName alpnCallback writeComplete".split(" ");
const REPORTED = "Open Close Error Data Writable Handshake End ConnectError Timeout Session Keylog ServerName ALPNCallback WriteComplete".split(" ");
/** In which they are looked at */
const ORDER = [0, 1, 3, 4, 8, 7, 6, 2, 5, 9, 10, 11, 12, 13];

export const enum On {
  Open,
  Close,
  Error,
  Data,
  Drain,
  Handshake,
  End,
  ConnectError,
  Timeout,
  Session,
  Keylog,
  ServerName,
  Protocols,
  Written,
}

/** What only node:net can say */
export const PRIVATE = { defaultTimeout: new E.JSSymbol("defaultTimeout"), fdIsWriteOnly: new E.JSSymbol("fdIsWriteOnly") };
PRIVATE.defaultTimeout.isPrivate = PRIVATE.fdIsWriteOnly.isPrivate = true;

/** What has been read and not yet looked at */
export class Given {
  readonly given: Gc<JS[]>;
  readonly known: int;

  constructor(from: JS) {
    const all = new Members(from === undefined ? refuse("SocketOptions.socket is required") : from, "SocketHandler");
    this.given = NAMES.map<JS>(name => all.any(atom(name)));
    const type = all.any("binaryType");
    if (type !== undefined && typeof type !== "string" && !(type instanceof E.StringObject)) all.mustBe("binaryType", "a string");
    this.known = type === undefined ? 1 : BINARY_TYPES.indexOf(E.toStr(type)) % 3;
    if (this.known < 0) all.mustBe("binaryType", '"arraybuffer", "buffer", or "uint8array"');
  }
}

/** The sockets of a listener share them. */
export class Handlers {
  binaryType = "nodebuffer";
  /** Of `connect` */
  promise: JSPromise | null = null;
  private all: (Handler | null)[] = [];

  constructor(from: Given) {
    this.take(from);
  }

  private take({ given, known }: Given): void {
    for (const i of ORDER) if (given[i] != null && !E.isCallable(given[i])) refuse('Expected "on' + REPORTED[i] + '" callback to be a function');
    if (given[On.Data] == null && given[On.Drain] == null) refuse('Expected at least "data" or "drain" callback');
    this.all = given.map<Handler | null>(f => (f == null ? null : new Handler(f)));
    this.binaryType = known === 1 ? "nodebuffer" : BINARY_TYPES[known];
  }

  reload(options: JSObject, complaint: string): void {
    const socket = option(options, "socket");
    if (socket === undefined) throw newError(complaint);
    this.take(new Given(socket));
  }

  become(other: Handlers): void {
    this.all = other.all.slice();
    this.binaryType = other.binaryType;
  }

  on(what: On): Handler | null {
    return this.all[what];
  }

  forget(what: On): void {
    this.all[what] = null;
  }

  takePromise(): JSPromise | null {
    const promise = this.promise;
    this.promise = null;
    return promise;
  }
}

export function tlsFrom(v: JS, isServer: boolean, isListener: boolean): Security | null {
  return v === true ? usualSecurity(isServer) : v === false ? null : securityFrom(v, isServer, isListener);
}

export class SocketOptions {
  readonly handlers: Handlers;
  readonly data: JS;
  readonly allowsHalfOpen: boolean;
  security: Security | null;
  readonly isExclusive: boolean;
  readonly reusesPort: boolean;
  readonly isOnly6: boolean;
  readonly pausesOnConnect: boolean;
  /** -1 unless it is given */
  readonly fd: i32;
  readonly isWriteOnly: boolean;
  readonly hasUsualTimeout: boolean;
  readonly localAddress: string;
  readonly localPort: u16;
  hostname = "";
  unix = "";
  port: u16 = 0;

  constructor(from: JSObject, isServer: boolean) {
    const all = new Members(from, "SocketOptions");
    const socket = new Given(all.any("socket"));
    this.data = all.any("data");
    this.allowsHalfOpen = all.flag("allowHalfOpen");
    const host = all.any("hostname", "host"), hostname = E.toBoolean(host) ? E.toStr(host) : null;
    const given = all.any("port"), port = given == null ? -1 : all.whole("port", E.toNumeric(given), 0, 65535);
    const tls = all.any("tls");
    this.security = tlsFrom(tls, isServer, isServer) ?? (!isServer && tls instanceof JSObject ? usualSecurity(false) : null);
    this.isExclusive = all.flag("exclusive");
    this.reusesPort = all.flag("reusePort");
    this.isOnly6 = all.flag("ipv6Only");
    this.pausesOnConnect = E.toBoolean(all.any("pauseOnConnect"));
    const unix = all.text("unix"), fd = all.any("fd");
    this.fd = fd === undefined ? -1 : all.whole("fd", fd, -2147483648, 2147483647);
    all.any("fdIsRawSocket");
    this.localAddress = all.text("localAddress");
    const localPort = all.any("localPort");
    if (typeof localPort !== "number" && E.toBoolean(localPort)) all.mustBe("localPort", "a number");
    this.localPort = typeof localPort === "number" ? Math.min(Math.max(localPort || 0, 0), 65535) & 65535 : 0;
    this.handlers = new Handlers(socket);
    this.isWriteOnly = from.getProp(PRIVATE.fdIsWriteOnly) === true;
    this.hasUsualTimeout = from.getProp(PRIVATE.defaultTimeout) !== false;
    if (fd !== undefined) return;
    if (unix !== "") this.unix = ["file://", "unix://", "sock://"].includes(unix.slice(0, 7)) ? unix.slice(7) : unix;
    else this.readHost(hostname ?? refuse('Expected either "hostname" or "unix"'), port);
  }

  private readHost(hostname: string, port: int): void {
    if (hostname === "") refuse('Expected a non-empty "hostname"');
    if (hostname.includes("\0")) refuse('"hostname" must not contain null bytes');
    const inName = port < 0 ? new Outline(hostname).portNumber : 0;
    if (inName < 0) refuse('Missing "port"');
    this.hostname = hostname;
    this.port = (port < 0 ? inName : port) & 65535;
  }
}
