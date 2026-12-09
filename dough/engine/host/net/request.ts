"use dough";
"use on demand";
import { asciiUpper, EMPTY } from "dough";
import { CONTENT_TYPE, Fields, FieldValue, named } from "../../../bun/http/fields.ts";
import { isToken, Method, METHODS } from "../../../bun/http/request-head.ts";
import * as E from "../../index.ts";
import { Args, JSObject, P, Peek, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Printer } from "../inspect.ts";
import { errorWithCode } from "../system.ts";
import { BlobObject } from "./blob.ts";
import { bodyFrom, Message, NO_BODY, Streamed, USED } from "./body.ts";
import { someFieldsFrom } from "./headers.ts";
import { methodNamed, ResponseObject } from "./response.ts";
import { hrefOf, Native, option, refuse } from "./shared.ts";
import { UrlObject } from "./url.ts";
import { newSignal, SignalObject } from "../web/signals.ts";
import { ReadableObject } from "../streams/readable.ts";
import { eachGlobal, former } from "../renewal.ts";

export const shapes = { request: E.NO_SHAPE, routed: E.NO_SHAPE };
eachGlobal<E.Shape>(it => former(shapes.request, (shapes.request = it)), () => E.NO_SHAPE);
eachGlobal<E.Shape>(it => former(shapes.routed, (shapes.routed = it)), () => E.NO_SHAPE);
const REFERRER = named("referrer");
export const REDIRECTS = ["follow", "manual", "error"];
const CACHES = ["default", "no-store", "reload", "no-cache", "force-cache", "only-if-cached"];
const MODES = ["same-origin", "no-cors", "cors", "navigate"];

export const enum Redirect {
  Follow,
  Manual,
  Error,
}

/** -1 if it is not given. */
export function choice(options: JSObject, name: Atom, among: string[]): int {
  const v = option(options, name);
  if (v == null) return -1;
  if (typeof v !== "string" && !(v instanceof E.StringObject)) refuse(name + " must be a string");
  const found = among.indexOf(E.toStr(v));
  return found >= 0 ? found : refuse(name + " must be one of '" + among.slice(0, -1).join("', '") + "' or '" + among[among.length - 1] + "'");
}

export class RequestObject extends Message {
  url = "";
  signal: SignalObject | null = null;
  redirect: int = Redirect.Follow;
  cache: int = 0;
  mode: int = 2;
  /** The name of `Method.Other` */
  private token = "";

  constructor(
    shape: E.Shape,
    public method: int,
  ) {
    super(shape);
  }

  get isPlain(): boolean {
    return this.shape === shapes.request;
  }

  atHand(what: Peek): JS | Empty {
    if (what === Peek.RequestHeaders) return this.headers ?? EMPTY;
    return what === Peek.Method ? this.methodName : what === Peek.RequestUrl && this.url !== "" ? this.url : EMPTY;
  }

  get methodName(): string {
    return this.method === Method.Other ? this.token : METHODS[this.method];
  }

  setMethod(name: string): void {
    this.method = numberOfMethod(name);
    this.token = name;
  }

  href(): string {
    return this.url;
  }

  abortSignal(): SignalObject {
    return (this.signal ??= newSignal());
  }

  /** What the route has found in the path, if there is one. */
  parameters(): JSObject | null {
    return null;
  }

  protected madeFields(fields: Fields): void {
    const origin = this.body instanceof Streamed ? this.body.stream.origin : null;
    const type = origin instanceof BlobObject && origin.isInMemory && !fields.has(CONTENT_TYPE) ? FieldValue.of(origin.contentType) : null;
    if (type !== null && type.text !== "") fields.set(CONTENT_TYPE, type);
  }

  cloneFields(): Fields | null {
    const fields = this.knownFields();
    return fields === null || fields.count === 0 ? null : fields.clone();
  }

  /** `other` is new. */
  copyTo(other: RequestObject): RequestObject {
    other.url ||= this.href();
    other.body = this.split();
    other.fields = this.cloneFields();
    other.signal = this.signalToShare();
    other.method = this.method;
    other.token = this.token;
    other.redirect = this.redirect;
    other.cache = this.cache;
    other.mode = this.mode;
    return other;
  }

  signalToShare(): SignalObject | null {
    return this.signal;
  }

  clone(): JSObject {
    this.expectUsable();
    return this.copyTo(new RequestObject(shapes.request, this.method));
  }

  print(to: Printer): void {
    const parameters = this.parameters();
    to.out.add(this.title(parameters === null ? "Request" : "BunRequest"));
    to.indented(() => {
      to.line('<r>method<d>:<r> "' + this.methodName + '"');
      to.comma();
      to.line('<r>url<d>:<r> "');
      to.tinted("\x1b[1m", this.href());
      to.out.add('"');
      to.comma();
      if (parameters !== null) {
        to.line("<r>params<d>:<r> ");
        to.plain(parameters);
        to.comma();
      }
      this.printHeaders(to);
      this.printBody(to, false);
    });
    to.line("}");
  }
}

/** The name of `init.method` */
export function methodFrom(v: JS): string {
  const name = E.toStr(v);
  const known = methodNamed(name);
  if (known >= 0) return METHODS[known];
  if (typeof v !== "string" && !(v instanceof E.StringObject)) return "GET";
  const upper = asciiUpper(name) ?? "";
  if (["CONNECT", "TRACE", "TRACK"].includes(upper)) E.throwType("'" + name + "' HTTP method is unsupported.");
  return ["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"].includes(upper) ? upper : isToken(name) ? name : "GET";
}

export function numberOfMethod(name: string): int {
  const known = METHODS.indexOf(name);
  return known < 0 ? Method.Other : known;
}

const pristine = (o: JSObject): Message | null => ((o instanceof RequestObject || o instanceof ResponseObject) && o.isPlain ? o : null);

/** These tell whether `from` has it. */
function takeBody(r: RequestObject, from: JSObject): boolean {
  const message = pristine(from);
  if (message !== null && message.body !== NO_BODY && message.body !== USED) {
    r.body = message.split();
    return true;
  }
  const body = option(from, "body");
  if (body === undefined) return false;
  if (body instanceof ReadableObject && E.toBoolean(option(from, "keepalive"))) E.throwType("keepalive");
  r.body = bodyFrom(body);
  return true;
}

function takeURL(r: RequestObject, from: JSObject, isInput: boolean): boolean {
  if (from instanceof ResponseObject && from.isPlain && from.url !== "") {
    r.url = from.url;
    return true;
  }
  const url = option(from, "url");
  if (url !== undefined) r.url = E.toStr(url);
  else if (isInput && E.isCallable(option(from, "toString"))) r.url = E.toStr(from);
  return r.url !== "";
}

function takeSignal(r: RequestObject, from: JSObject): boolean {
  const signal = option(from, "signal");
  if (signal === undefined) return false;
  if (signal !== null && !(signal instanceof SignalObject)) E.throwType("Failed to construct 'Request': signal is not of type AbortSignal.");
  r.signal = signal;
  return true;
}

function takeHeaders(r: RequestObject, from: JSObject): boolean {
  const message = pristine(from);
  const headers = message === null ? option(from, "headers") : undefined;
  if (message instanceof RequestObject) r.fields = message.cloneFields();
  else if (message !== null) r.fields = message.fields?.clone() ?? null;
  else if (headers !== undefined) r.fields = someFieldsFrom(headers);
  return message !== null || headers !== undefined;
}

function takeMethod(r: RequestObject, from: JSObject, isInput: boolean): boolean {
  const message = pristine(from);
  if (message instanceof ResponseObject && !isInput) return false;
  const method = message === null ? option(from, "method") : undefined;
  if (message instanceof RequestObject) r.setMethod(message.methodName);
  else if (message instanceof ResponseObject) r.method = message.method;
  else if (method !== undefined) r.setMethod(methodFrom(method));
  return message !== null || method !== undefined;
}

function chosen(sources: JSObject[], name: Atom, among: string[], of: (r: RequestObject) => int, otherwise: int): int {
  for (const from of sources) {
    const found = from instanceof RequestObject && from.isPlain ? of(from) : choice(from, name, among);
    if (found >= 0) return found;
  }
  return otherwise;
}

export function isURLLike(v: JS): boolean {
  return typeof v === "string" || v instanceof E.StringObject || v instanceof UrlObject;
}

export function newRequest(input: JS, init: JS, shape: E.Shape): RequestObject {
  const request = new RequestObject(shape, Method.Get);
  if (input == null || typeof input === "number" || typeof input === "boolean") {
    E.throwType("Failed to construct 'Request': expected non-empty string or object, got " + (input === null ? "null" : typeof input));
  }
  const isURL = isURLLike(input);
  if (isURL) request.url = E.toStr(input);
  else if (!(input instanceof JSObject)) E.throwType("Failed to construct 'Request': expected non-empty string or object");
  const sources: JSObject[] = init instanceof JSObject ? [init] : [];
  if (!isURL) sources.push(input as JSObject);
  const only = sources.length === 1 ? sources[0] : null;
  if (only instanceof RequestObject && only.isPlain) return only.copyTo(request);
  const isInput = (from: JSObject): boolean => !isURL && from === input;
  sources.some(from => takeBody(request, from));
  if (request.url === "") sources.some(from => takeURL(request, from, isInput(from)));
  sources.some(from => takeSignal(request, from));
  sources.some(from => takeHeaders(request, from));
  sources.some(from => takeMethod(request, from, isInput(from)));
  request.redirect = chosen(sources, "redirect", REDIRECTS, r => r.redirect, request.redirect);
  request.cache = chosen(sources, "cache", CACHES, r => r.cache, request.cache);
  request.mode = chosen(sources, "mode", MODES, r => r.mode, request.mode);
  if (request.url === "") E.throwType("Failed to construct 'Request': url is required.");
  const href = hrefOf(request.url);
  if (href === "") throw errorWithCode(realm.typeErrorProto, "ERR_INVALID_URL", "Failed to construct 'Request': Invalid URL \"" + request.url + '"');
  request.url = href;
  if (request.fields !== null) request.noteType();
  return request;
}

export function defineRequest(): JSObject {
  const c = new Native<RequestObject>("Request", v => (v instanceof RequestObject ? v : null));
  for (const name of ["arrayBuffer", "blob", "body", "bodyUsed", "bytes"]) Message.defineBody(c, name);
  c.getter("cache", r => CACHES[r.cache]);
  c.method("clone", 1, r => r.clone());
  c.getter("credentials", () => "include");
  c.getter("destination", () => "");
  for (const name of ["formData", "headers"]) Message.defineBody(c, name);
  c.getter("integrity", () => "");
  Message.defineBody(c, "json");
  c.getter("method", r => r.methodName, P.Enumerable, Peek.Method);
  c.getter("mode", r => MODES[r.mode]);
  c.getter("redirect", r => REDIRECTS[r.redirect]);
  c.getter("referrer", r => r.fields?.get(REFERRER) ?? "");
  c.getter("referrerPolicy", () => "");
  c.getter("signal", r => r.abortSignal());
  for (const name of ["text", "textStream"]) Message.defineBody(c, name);
  c.getter("url", r => r.href(), P.Enumerable, Peek.RequestUrl);
  const Request = c.finish(0, (args: Args, shape: E.Shape) => newRequest(args.at(0), args.at(1), shape));
  shapes.request = E.rootShape(c.proto);
  return Request;
}
