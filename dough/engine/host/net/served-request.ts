"use dough";
import { latin1 } from "dough";
import { COOKIE, Fields, Initials } from "../../../bun/http/fields.ts";
import { RequestHead } from "../../../bun/http/request-head.ts";
import { isAuthority, looselyDecoded, originForm } from "../../../bun/http/url.ts";
import * as E from "../../index.ts";
import { JSObject, Loose, P } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Attribute, throwCoded } from "../../web/dom-exception.ts";
import { specificType } from "../system.ts";
import { textOf } from "./blob.ts";
import { RequestObject, shapes } from "./request.ts";
import { Serving } from "./serving.ts";
import { abortError, cookies, hrefOf, quietly } from "./shared.ts";
import { SignalObject } from "../web/signals.ts";
import { eachGlobal, former } from "../renewal.ts";

let parametersShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(parametersShape, (parametersShape = it)), () => E.NO_SHAPE);

class RoutedRequest extends RequestObject {
  found: JSObject | null = null;
  jar: JS = undefined;

  parameters(): JSObject | null {
    return this.found;
  }

  cookieMap(): JS {
    return (this.jar ??= cookies.call("parse", this.someFields(Initials.OfCookies).get(COOKIE) ?? ""));
  }

  /** At least those */
  someFields(initials: Initials): Fields {
    return this.allFields();
  }

  clone(): JSObject {
    const found = this.found;
    if (found === null) return super.clone();
    this.expectUsable();
    const copy = new RoutedRequest(shapes.routed, this.method);
    const parameters = new E.PlainObject(parametersShape, 0);
    this.copyTo(copy);
    for (const key of E.enumerableKeys(found)) parameters.create(key, found.getProp(key));
    copy.found = parameters;
    if (this.jar !== undefined) copy.jar = cookies.call("clone", this.jar);
    return copy;
  }
}

/** What it says is read when somebody asks for it. */
/** What a WebSocket has to keep of the request that it began with */
export class Fate {
  /** Empty unless it has been aborted */
  cause = "";
  constructor(public signal: SignalObject | null) {}

  abort(cause: string = "The connection was closed."): void {
    if (this.cause !== "") return;
    this.cause = cause;
    quietly(() => this.signal?.abort(abortError(cause)));
  }
}

export class ServedRequest extends RoutedRequest {
  /** Until it has been answered */
  serving: Serving | null = null;
  private known: Fate | null = null;
  private readonly targetStart: usize;
  private readonly targetEnd: usize;
  private readonly hostStart: usize;
  private readonly hostEnd: usize;

  constructor(
    shape: E.Shape,
    method: int,
    head: RequestHead,
    private readonly bytes: Lasting<Uint8Array>,
    private readonly isSecure: boolean,
  ) {
    super(shape, method);
    this.targetStart = head.methodEnd + 1;
    this.targetEnd = head.targetEnd;
    this.hostStart = head.hostStart;
    this.hostEnd = head.hostEnd;
  }

  knownFields(): Fields | null {
    return (this.fields ??= Fields.parse(this.bytes, this.targetEnd + 11, false));
  }

  someFields(initials: Initials): Fields {
    return (initials === Initials.OfConditions ? null : this.fields) ?? Fields.parse(this.bytes, this.targetEnd + 11, false, initials);
  }

  target(): string {
    return textOf(this.bytes.subarray(this.targetStart, this.targetEnd));
  }

  private findHref(): string {
    const path = originForm(this.target());
    const host = latin1(this.bytes.subarray(this.hostStart, this.hostEnd));
    if (!path.startsWith("/") || !isAuthority(host)) return path;
    const url = (this.isSecure ? "https://" : "http://") + host + path;
    return hrefOf(url) || url;
  }

  href(): string {
    return (this.url ||= this.findHref());
  }

  abortSignal(): SignalObject {
    if (this.signal !== null) return this.signal;
    const signal = super.abortSignal();
    const known = this.known;
    if (known !== null) known.signal = signal;
    if (known !== null && known.cause !== "") signal.abort(abortError(known.cause));
    return signal;
  }

  signalToShare(): SignalObject | null {
    return this.abortSignal();
  }

  get fate(): Fate {
    return (this.known ??= new Fate(this.signal));
  }

  /** `bounds` are those of the values in `path`. */
  setParameters(names: string[], path: Uint8Array, bounds: usize[]): void {
    const found = new E.PlainObject(names.length === 0 ? E.rootShape(null) : parametersShape, names.length & 127);
    for (let i = 0; i < names.length; i++) {
      const value = i * 2 < bounds.length ? looselyDecoded(path.subarray(bounds[i * 2], bounds[i * 2 + 1])) : "";
      if (names[i] !== "") found.define(E.keyOfString(names[i]), E.dataDesc(value, P.Writable | P.Enumerable));
    }
    this.found = found;
  }
}

export function defineRoutedRequest(): void {
  const tagged = new Loose(E.rootShape(null));
  tagged.append(E.symToStringTag, "RequestParams", P.Hidden);
  parametersShape = E.rootShape(E.newProto(tagged));
  const proto = E.newProto(shapes.request.proto!);
  const getter = (name: Atom, get: Own<(r: RoutedRequest) => JS>): void =>
    proto.append(name, new Attribute(E.newNative("get " + name, 0, self => (self instanceof RoutedRequest ? get(self) : undefined)), undefined), P.Enumerable | P.Accessor);
  getter("params", r => r.found);
  getter("cookies", r => r.cookieMap());
  const clone = (self: JS): JS =>
    self instanceof RoutedRequest ? self.clone() : throwCoded("ERR_INVALID_THIS", "Expected this to be instanceof BunRequest, but received " + specificType(self));
  proto.append("clone", E.newNative("clone", 1, self => clone(self)), P.All);
  E.tag(proto, "BunRequest");
  shapes.routed = E.rootShape(proto);
}
