"use dough";
"use on demand";
import { Tls } from "../../../bun/crypto/tls.ts";
import { Offer, Pool } from "../../../bun/http/pool.ts";
import { Fields } from "../../../bun/http/fields.ts";
import { exemptionsBy, isExempt, Proxy, proxyNamedBy } from "../../../bun/http/proxy.ts";
import { Parts } from "../../../bun/http/url.ts";
import * as E from "../../index.ts";
import { Args, JSObject, JSPromise, Loose } from "../../index.ts";
import type { JS } from "../../index.ts";
import { invalidArgument, specificType, whenCollected } from "../system.ts";
import { expectRoomFor, fieldsFrom } from "./headers.ts";
import { certificates, hrefOf, integerIn, Native, newNodeBuffer, option, outOfRange, pages, refuse, strictBoolean, typeErrorWith, unwrapped, variable } from "./shared.ts";
import { Security, securityFrom, securityOfRequest, usualSecurity } from "./tls-options.ts";
import { WRONG_NAME } from "./tls-trouble.ts";
import { UrlObject } from "./url.ts";

/** How to get to a server */
export class Route {
  security: Security | null = null;
  securityOfProxy: Security | null = null;
  rejects: boolean | null = null;
  checkIdentity: JS = undefined;
  checkIdentityOfProxy: JS = undefined;
  proxy: Proxy | null = null;
  isDirect = false;
  unix = "";
  offer: Offer = Offer.Either;
  avoidsQuic = false;

  readTls(tls: JSObject): void {
    const rejects = option(tls, "rejectUnauthorized");
    if (typeof rejects === "boolean" || typeof rejects === "number") this.rejects = E.toInt32(rejects) !== 0;
    this.checkIdentity = Route.checkIn(tls, "tls") ?? this.checkIdentity;
    this.security = securityOfRequest(tls);
  }

  readTlsOfProxy(tls: JS): void {
    if (!E.toBoolean(tls)) return;
    if (tls !== true && !(tls instanceof JSObject)) refuse('The "proxy.tls" property must be of type object. Received ' + specificType(tls));
    if (tls instanceof JSObject) this.checkIdentityOfProxy = Route.checkIn(tls, "proxy.tls") ?? undefined;
    this.securityOfProxy = (tls === true ? null : securityFrom(tls, false)) ?? usualSecurity(false);
  }

  private static checkIn(tls: JSObject, name: string): JS {
    const check = option(tls, "checkServerIdentity");
    return check == null || E.isCallable(check) ? check : refuse('The "' + name + '.checkServerIdentity" property must be of type function. Received ' + E.typeOf(check));
  }

  private static check(tls: Tls, how: JS): JS {
    if (how instanceof JSObject && E.realmOf(how).era.isOver) return WRONG_NAME;
    const certificate = certificates.call("legacyOf", newNodeBuffer(tls.peerCertificates[0].slice()));
    const result = pages.call("invoke", how, tls.serverName, certificate);
    if (!E.toBoolean(result) || (result instanceof JSObject && !(result instanceof JSPromise))) return result;
    const message = 'Expected undefined or an Error to be returned from the "tls.checkServerIdentity" function but got ' + specificType(result) + ".";
    return typeErrorWith("ERR_INVALID_RETURN_VALUE", message);
  }

  /** What the script has against the server, if anything */
  verdictOn(tls: Tls, isProxy: boolean, ifThrown: (thrown: JS) => JS): JS {
    if (!tls.context.options.ignoresHost || tls.peerCertificates.length === 0 || tls.authorizationError !== "") return undefined;
    const verdict = E.attempt<JS>(() => Route.check(tls, isProxy ? this.checkIdentityOfProxy : this.checkIdentity), ifThrown);
    return E.toBoolean(verdict) && tls.context.options.rejectUnauthorized ? verdict : undefined;
  }

  get hasPolicy(): boolean {
    return this.isDirect || this.proxy !== null;
  }

  /** False if it cannot be used. */
  readProxy(v: JS): boolean {
    if (v === true) invalidProxy(v);
    if (v === false) this.isDirect = true;
    if (v == null || v === "" || v === false) return true;
    const isPlain = typeof v === "string" || v instanceof UrlObject;
    const url = isPlain ? v : v instanceof JSObject ? option(v, "url") : undefined;
    if (url == null) return false;
    const href = hrefOf(E.toStr(url));
    if (href === "") throw typeErrorWith("ERR_INVALID_ARG_VALUE", "fetch() proxy URL is invalid");
    const headers = isPlain ? undefined : option(v as JSObject, "headers");
    const fields = headers == null ? new Fields() : fieldsFrom(headers);
    expectRoomFor(fields);
    this.proxy = new Proxy(new Parts(href.includes("://") ? href : "http://" + href), fields, isPlain || strictBoolean(v as JSObject, "respectNoProxy") !== false);
    return true;
  }

  readUnix(given: JS): boolean {
    const v = unwrapped(given);
    if (typeof v !== "string" || v === "") return false;
    this.unix = v.startsWith("/") || v.startsWith("\0") ? v : process.cwd() + "/" + v;
    return true;
  }

  proxyFor(url: Parts): Proxy | null {
    const proxy = this.isDirect || this.unix !== "" ? null : (this.proxy ?? proxyOfEnvironment(url.isSecure));
    return proxy === null || (proxy.hasExemptions && isExempt(exemptionsBy(variable), url.hostname, url.port)) ? null : proxy;
  }
}

function invalidProxy(v: JS): never {
  invalidArgument("proxy", 'a string, a URL, an object with a "url", or false', v);
}

function proxyOfEnvironment(isSecure: boolean): Proxy | null {
  const text = proxyNamedBy(variable, isSecure);
  return text === "" ? null : new Proxy(new Parts(hrefOf(text.includes("://") ? text : "http://" + text)), new Fields(), true);
}

export const commonPool = new Pool(64, 300, null);

export class Session extends Loose {
  readonly route = new Route();
  keepsAlive = true;
  pool = new Pool(64, 300);
  bound: JS = undefined;

  private readKeepAlive(v: JS): void {
    if (typeof v === "boolean") this.keepsAlive = v;
    if (v == null || typeof v === "boolean") return;
    if (!(v instanceof JSObject)) refuse("FetchSession: 'keepAlive' must be a boolean or an object");
    const seconds = option(v, "idleTimeout") ?? 300;
    if (typeof seconds !== "number" || !(seconds > 0 && seconds < Infinity)) refuse("FetchSession: 'keepAlive.idleTimeout' must be a positive number");
    const count = option(v, "maxIdleSockets");
    if (count !== count) outOfRange("keepAlive.maxIdleSockets", ">= 1 and <= 65535", count);
    this.pool = new Pool(count === undefined ? 64 : integerIn(count, "keepAlive.maxIdleSockets", 1, 65535), Math.min(Math.ceil(seconds), 1e6) >>> 0);
  }

  read(options: JS): Session {
    if (options == null) return this;
    if (!(options instanceof JSObject)) refuse("FetchSession: options must be an object");
    const tls = option(options, "tls");
    if (tls instanceof JSObject) this.route.readTls(tls);
    else if (tls != null) refuse("FetchSession: 'tls' must be an object");
    const proxy = option(options, "proxy");
    if (!this.route.readProxy(proxy)) invalidProxy(proxy);
    const unix = option(options, "unix");
    if (!this.route.readUnix(unix) && unix != null) refuse("FetchSession: 'unix' must be a non-empty string");
    if (this.route.unix !== "" && this.route.proxy !== null) refuse("FetchSession: cannot use a proxy with a unix socket");
    this.readKeepAlive(option(options, "keepAlive"));
    return this;
  }
}

export function defineSession(fetchIn: Own<(session: Session, args: Args) => JS>): JSObject {
  const c = new Native<Session>("FetchSession", v => (v instanceof Session ? v : null));
  c.method("close", 0, s => void s.pool.closeAll());
  c.getter("fetch", s => (s.bound ??= E.newNative("fetch", 1, (self, args) => fetchIn(s, args))));
  c.disposesLike("close");
  return c.finish(0, (args, shape) => {
    const session = new Session(shape).read(args.at(0));
    const pool = session.pool;
    whenCollected(session, () => pool.closeAll());
    return session;
  });
}

/** 0: not at all. */
export class Compression implements Value {
  constructor(
    readonly encoding: string,
    readonly level: JS,
  ) {}
}

const ENCODINGS = ["gzip", "deflate", "br", "zstd"];

export function compressionFrom(asked: JS): Compression | null {
  const v = unwrapped(asked);
  if (v == null || v === false) return null;
  if (v === true) return new Compression("gzip", undefined);
  const expect = (name: string, encoding: string): string =>
    ENCODINGS.includes(encoding) ? encoding : refuse("fetch: '" + name + '\' must be "gzip", "deflate", "br", or "zstd"');
  if (typeof v === "string") return new Compression(expect("compress", v), undefined);
  if (!(v instanceof JSObject)) invalidArgument("compress", "of type boolean, string, or object", v);
  const given = option(v, "encoding");
  const encoding = typeof given === "string" ? expect("compress.encoding", given) : invalidArgument("compress.encoding", "of type string", given);
  const level = option(v, "level");
  if (level == null) return new Compression(encoding, undefined);
  return new Compression(encoding, integerIn(level, "compress.level", encoding === "zstd" ? 1 : 0, encoding === "zstd" ? 22 : encoding === "br" ? 11 : 12));
}
