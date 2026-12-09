"use dough";
"use on demand";
import { asciiUpper, EMPTY } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { CONTENT_ENCODING, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, Fields, LOCATION, valueOf } from "../../../bun/http/fields.ts";
import { JSON_TYPE } from "../../../bun/http/mime.ts";
import { Method, METHODS } from "../../../bun/http/request-head.ts";
import { Coding, codingNamed } from "../../../bun/http/response-head.ts";
import { stringify } from "../../builtins/json.ts";
import * as E from "../../index.ts";
import { Args, JSObject, P, Peek } from "../../index.ts";
import type { JS } from "../../index.ts";
import { Printer } from "../inspect.ts";
import { bodyFrom, EMPTY_BODY, Message, Nothing, Streamed, USED } from "./body.ts";
import { fieldValue, someFieldsFrom } from "./headers.ts";
import { RequestObject } from "./request.ts";
import { copyOf, given, hrefOf, Native, option, refuse, then, toInt64Text } from "./shared.ts";
import { bytesOf } from "../system.ts";
import { Fact, ReadableObject } from "../streams/readable.ts";
import { As, BlobObject } from "./blob.ts";
import { Remote } from "./remote.ts";
import { net } from "./index.ts";
import { binding } from "../builtins.ts";
import { eachGlobal, former } from "../renewal.ts";

let responseShape = E.NO_SHAPE;
eachGlobal<E.Shape>(it => former(responseShape, (responseShape = it)), () => E.NO_SHAPE);
const JSON_VALUE = valueOf(JSON_TYPE);

/** -1 if there is none of that name. */
export function methodNamed(name: string): int {
  const found = METHODS.indexOf(name);
  return found >= 0 || name !== lowered(name) ? found : METHODS.indexOf(asciiUpper(name) ?? "");
}

function statusFrom(v: JS): u16 {
  const n = typeof v === "number" ? v : v instanceof E.JSBigInt ? Number(v.toString(10)) : E.toNumber(v) || 0;
  return (n >= 200 && n < 600) || Math.trunc(n) === 101 ? n & 1023 : E.throwRange("The status provided (" + toInt64Text(n) + ") must be 101 or in the range of [200, 599]");
}

/** Of a stream that is made of something native */
export function consumeNative(stream: ReadableObject, as: int): JS {
  net(binding());
  const holder = new ResponseObject(), { origin } = stream;
  holder.body = new Streamed(stream);
  if (as !== As.Blob) return holder.consume(as as As);
  const isElsewhere = origin instanceof BlobObject && !origin.isInMemory;
  const type = origin instanceof BlobObject && !isElsewhere ? origin.type : "";
  const promise = holder.consume(isElsewhere ? As.Bytes : As.Blob);
  const plain = (v: JS): JS => {
    const blob = v instanceof BlobObject ? v : BlobObject.of(copyOf(bytesOf(v, "")));
    blob.type = type;
    blob.name = null;
    blob.isFile = false;
    return blob;
  };
  if (!(promise instanceof E.JSPromise)) return promise;
  return promise.state === E.State.Fulfilled && !isElsewhere ? (plain(promise.value), promise) : then(promise, plain);
}

export class ResponseObject extends Message {
  status: u16 = 200;
  statusText = "";
  method: int = Method.Get;
  url = "";
  isRedirected = false;

  constructor(shape: E.Shape = responseShape) {
    super(shape);
  }

  copyInit(from: ResponseObject): void {
    this.fields = from.fields?.clone() ?? null;
    this.status = from.status;
    this.statusText = from.statusText;
    this.method = from.method;
  }

  initialize(init: JSObject): void {
    if (init instanceof ResponseObject && init.isPlain) return this.copyInit(init);
    if (init instanceof RequestObject && init.isPlain) {
      this.fields = init.cloneFields();
      this.method = init.method === Method.Other ? Method.Get : init.method;
      return;
    }
    const headers = option(init, "headers");
    if (headers !== undefined) this.fields = someFieldsFrom(headers);
    const status = option(init, "status");
    if (status !== undefined) this.status = statusFrom(status);
    const text = given(init, "statusText");
    if (text !== undefined) this.statusText = E.toStr(text);
    const method = given(init, "method");
    const known = method === undefined ? -1 : methodNamed(E.toStr(method));
    if (known >= 0) this.method = known;
  }

  /** They are gone once they have been sent, but for who has got hold of them. */
  takeFields(): Fields | null {
    const fields = this.fields;
    this.fields = null;
    return fields;
  }

  /** A script may be passing on what `fetch` has unpacked. */
  private dropFieldsOfPackedBody(fields: Fields): void {
    const unpackedFrom = (this.body instanceof Nothing ? fields.unpackedFrom : this.factsOfBody) & Fact.Unpacked;
    if (unpackedFrom === 0) return;
    const codings = (fields.get(CONTENT_ENCODING) ?? "").split(",").map(each => codingNamed(each.trim())).filter(each => each !== Coding.Identity);
    if (codings.length !== 1 || 1 << codings[0] !== unpackedFrom) return;
    fields.withdraw(CONTENT_ENCODING);
    fields.withdraw(CONTENT_LENGTH);
    const range = fields.get(CONTENT_RANGE) ?? "", total = range.slice(range.indexOf("/") + 1);
    if (this.status !== 206 || range !== "bytes 0-" + (Number(total) - 1) + "/" + Number(total)) return;
    fields.withdraw(CONTENT_RANGE);
    this.status = 200;
    this.statusText = "";
  }

  prepareToSend(): void {
    const fields = this.fields;
    if (fields !== null) this.dropFieldsOfPackedBody(fields);
    if (this.impliedType === "" || this.body instanceof BlobObject) return;
    if (!(this.simplify() instanceof BlobObject)) this.allFields();
  }

  clone(): ResponseObject {
    this.expectUsable();
    const copy = new ResponseObject();
    copy.body = this.split();
    copy.copyInit(this);
    copy.url = this.url;
    copy.isRedirected = this.isRedirected;
    return copy;
  }

  atHand(what: Peek): JS | Empty {
    if (what === Peek.Status) return this.status;
    if (what === Peek.Ok) return this.isOk;
    if (what === Peek.ResponseHeaders) return this.headers ?? EMPTY;
    if (what === Peek.Redirected) return this.isRedirected;
    return what === Peek.StatusText ? this.statusText : what === Peek.ResponseUrl ? this.url : EMPTY;
  }

  get isOk(): boolean {
    return this.status >= 200 && this.status <= 299;
  }

  print(to: Printer): void {
    const field = (name: string, v: JS): void => {
      to.line("<r>" + name + "<d>:<r> ");
      to.value(v);
      to.comma();
    };
    to.out.add(this.title("Response"));
    to.indented(() => {
      field("ok", this.isOk);
      to.line('<r>url<d>:<r> "<r>');
      to.tinted("\x1b[1m", this.url);
      to.out.add('"');
      to.comma();
      field("status", this.status);
      to.line('<r>statusText<d>:<r> <r>"');
      to.tinted("\x1b[1m", this.statusText);
      to.out.add('"');
      to.comma();
      this.printHeaders(to);
      to.comma();
      field("redirected", this.isRedirected);
      to.resetLine();
      to.line("<r>bodyUsed<d>:<r> ");
      to.value(this.body === USED);
      this.printBody(to, true);
    });
    to.line("}");
    to.resetLine();
  }

  get isPlain(): boolean {
    return this.shape === responseShape;
  }
}

/** Its fields are sent in their order. */
export class Bundled extends ResponseObject {}

function takeType(response: ResponseObject, from: Message): void {
  const body = response.body;
  if (body instanceof Streamed) return void (body.type = from.impliedType);
  response.allFields();
  response.noteType(from);
}

function leadTo(remote: Remote, response: ResponseObject): JSObject {
  response.allFields().set(LOCATION, fieldValue("Location", remote.link(900)));
  response.status = 302;
  response.isRedirected = true;
  return response;
}

function construct(args: Args, shape: E.Shape): JSObject {
  const response = new ResponseObject(shape);
  const init = args.at(1), given = args.at(0), remote = given instanceof BlobObject ? given.remote : null;
  if (remote !== null) return init == null ? leadTo(remote, response) : refuse("new Response(s3File) does not support ResponseInit options");
  if (init instanceof JSObject) response.initialize(init);
  else if (init != null) refuse("Failed to construct 'Response': The provided body value is not of type 'ResponseInit'");
  response.body = bodyFrom(args.at(0));
  if (response.fields !== null) response.noteType();
  else if (init instanceof Message && response.impliedType === "" && init.impliedType !== "") takeType(response, init);
  return response;
}

function jsonText(v: JS): string {
  if (v instanceof E.JSBigInt && !E.isCallable(E.getV(v, "toJSON"))) E.throwType("Do not know how to serialize a BigInt");
  const text = stringify(v, undefined, undefined);
  return typeof text === "string" ? text : E.throwType("Value is not JSON serializable");
}

function json(args: Args): JS {
  const response = new ResponseObject();
  const text = args.length === 0 ? "" : jsonText(args.at(0));
  response.body = text === "" ? EMPTY_BODY : text;
  const init = args.at(1);
  if (typeof init === "number") response.status = Math.min(Math.max(E.toInt32(init), 0), 65535);
  else if (init instanceof JSObject) response.initialize(init);
  const fields = response.allFields();
  if (!fields.has(CONTENT_TYPE)) fields.append(CONTENT_TYPE, JSON_VALUE);
  return response;
}

function isRedirection(status: int): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

function expectRedirection(status: int): u16 {
  return isRedirection(status) ? status & 1023 : E.throwRange("Failed to execute 'redirect' on 'Response': Invalid status code");
}

function redirect(args: Args): JS {
  const url = args.length === 0 ? "" : E.toStr(args.at(0));
  const response = new ResponseObject();
  const init = args.at(1);
  response.status = typeof init === "number" ? expectRedirection(E.toInt32(init)) : 302;
  if (init instanceof JSObject) response.initialize(init);
  else if (typeof init === "string" && isRedirection(E.toInt32(init))) response.status = E.toInt32(init) & 1023;
  if (response.status !== 200) expectRedirection(response.status);
  response.allFields().set(LOCATION, fieldValue("Location", hrefOf(url) || url));
  return response;
}

function error(): JS {
  const response = new ResponseObject();
  response.status = 0;
  return response;
}

export function defineResponse(): JSObject {
  const c = new Native<ResponseObject>("Response", v => (v instanceof ResponseObject ? v : null));
  for (const name of ["arrayBuffer", "blob", "body", "bodyUsed", "bytes"]) Message.defineBody(c, name);
  c.method("clone", 1, r => r.clone());
  for (const name of ["formData", "headers", "json"]) Message.defineBody(c, name);
  c.getter("ok", r => r.isOk, P.Enumerable, Peek.Ok);
  c.getter("redirected", r => r.isRedirected, P.Enumerable, Peek.Redirected);
  c.getter("status", r => r.status, P.Enumerable, Peek.Status);
  c.getter("statusText", r => r.statusText, P.Enumerable, Peek.StatusText);
  for (const name of ["text", "textStream"]) Message.defineBody(c, name);
  c.getter("type", r => (r.status === 0 ? "error" : r.url !== "" ? "basic" : "default"));
  c.getter("url", r => r.url, P.Enumerable, Peek.ResponseUrl);
  const Response = c.finish(0, construct);
  const add = (name: Atom, body: Own<(args: Args) => JS>): void => Response.append(name, E.newNative(name, 0, (self, args) => body(args)), P.Enumerable | P.Writable);
  add("error", error);
  add("json", json);
  add("redirect", redirect);
  responseShape = E.rootShape(c.proto);
  return Response;
}
