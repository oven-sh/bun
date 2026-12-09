"use dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { breaksField, bucketIn, Credentials, Errand, regionOf } from "../../../bun/s3/signing.ts";
import { Manner } from "../../../bun/s3/upload.ts";
import * as E from "../../index.ts";
import { JSObject, realm } from "../../index.ts";
import type { JS } from "../../index.ts";
import type { Printer } from "../inspect.ts";
import { errorWithCode, invalidArgument } from "../system.ts";
import { option, refuse, strictBoolean, toInt64Text, variable } from "./shared.ts";
import { parsed } from "./url.ts";

export const LONGEST_PART = 5368709120;
const SHORTEST_PART = 5242880;
const ACLS = [
  ...["private", "public-read", "public-read-write", "aws-exec-read", "authenticated-read"],
  ...["bucket-owner-read", "bucket-owner-full-control", "log-delivery-write"],
];
const CLASSES = [
  ...["STANDARD", "STANDARD_IA", "INTELLIGENT_TIERING", "EXPRESS_ONEZONE", "ONEZONE_IA", "GLACIER", "GLACIER_IR"],
  ...["REDUCED_REDUNDANCY", "OUTPOSTS", "DEEP_ARCHIVE", "SNOW"],
];

/** False if there is no host in it */
function setEndpoint(of: Credentials, text: string): boolean {
  const scheme = text.indexOf("://"), bare = text.slice(scheme < 0 ? 0 : scheme + 3);
  const first = lowered(text.slice(0, 1)), isStart = (first >= "a" && first <= "z") || (first >= "0" && first <= "9") || "@[-_:".includes(first);
  if (!isStart || bare === "" || bare === "@" || bare.startsWith("/")) return false;
  const url = parsed(scheme < 0 ? "https://" + text : text, null);
  const whole = url === null ? bare : url.host + url.pathname;
  of.endpoint = whole.endsWith("/") ? whole.slice(0, -1) : whole;
  of.isInsecure = (url?.href ?? text).startsWith("http:");
  return true;
}

export function credentialsOfEnvironment(): Credentials {
  const c = new Credentials();
  c.accessKeyId = variable("S3_ACCESS_KEY_ID") || variable("AWS_ACCESS_KEY_ID");
  c.secretAccessKey = variable("S3_SECRET_ACCESS_KEY") || variable("AWS_SECRET_ACCESS_KEY");
  c.region = variable("S3_REGION") || variable("AWS_REGION");
  setEndpoint(c, variable("S3_ENDPOINT") || variable("AWS_ENDPOINT"));
  c.bucket = variable("S3_BUCKET") || variable("AWS_BUCKET");
  c.sessionToken = variable("S3_SESSION_TOKEN") || variable("AWS_SESSION_TOKEN");
  return c;
}

/** Empty if it is not given */
export function textIn(from: JSObject, name: Atom, isStrict: boolean = true): string {
  const v = option(from, name);
  if (typeof v === "string" || v instanceof E.StringObject) return E.toStr(v);
  return v != null && isStrict ? invalidArgument(name, "of type string", v) : "";
}

function fieldIn(from: JSObject, name: Atom): string {
  const text = textIn(from, name);
  return breaksField(text) ? refuse(name + " must not contain newline characters (CR/LF) or null bytes") : text;
}

export function int32In(from: JSObject, name: Atom): int | null {
  const given = option(from, name), v = given instanceof E.JSBigInt ? Number(E.toStr(given)) : given;
  return v == null ? null : typeof v !== "number" ? E.toInt32(v) : 0 + ((Math.trunc(Math.min(Math.max(v, -2147483648), 2147483647)) || 0) as int);
}

function within(n: number, name: string, least: int, most: int | null): int {
  if (n >= least && n <= (most ?? Infinity)) return 0 + (n as int);
  const must = ">= " + least + (most === null ? "" : " and <= " + most);
  throw errorWithCode(realm.rangeErrorProto, "ERR_OUT_OF_RANGE", 'The value of "' + name + '" is out of range. It must be ' + must + ". Received " + (n === Infinity ? "9223372036854775807" : toInt64Text(n)));
}

function sizeIn(from: JSObject, name: Atom): int | null {
  const v = option(from, name);
  if (v == null) return null;
  return within(Math.trunc(v instanceof E.JSBigInt ? Number(E.toStr(v)) : E.toNumber(v)) || 0, name, SHORTEST_PART, LONGEST_PART);
}

function choiceIn(from: JSObject, name: Atom, among: string[]): string {
  const v = option(from, name);
  if (v == null) return "";
  const text = typeof v === "string" || v instanceof E.StringObject ? E.toStr(v) : refuse(name + " must be a string");
  return among.includes(text) ? text : refuse(name + ' must be one of "' + among.join('", "') + '"');
}

/** Who asks, and how */
export class Terms {
  acl = "";
  storageClass = "";
  requesterPays = false;
  disposition = "";
  type = "";
  encoding = "";

  constructor(
    readonly credentials: Credentials,
    readonly manner: Manner = new Manner(),
  ) {}

  /** What describes the content is not handed down. */
  with(options: JS): Terms {
    const terms = new Terms(this.credentials.copy(), this.manner.copy());
    [terms.acl, terms.storageClass, terms.requesterPays] = [this.acl, this.storageClass, this.requesterPays];
    if (options instanceof JSObject) terms.read(options);
    return terms;
  }

  private read(from: JSObject): void {
    const c = this.credentials, { manner } = this;
    c.accessKeyId = textIn(from, "accessKeyId") || c.accessKeyId;
    c.secretAccessKey = textIn(from, "secretAccessKey") || c.secretAccessKey;
    c.region = textIn(from, "region") || c.region;
    const endpoint = textIn(from, "endpoint");
    if (endpoint !== "" && !setEndpoint(c, endpoint)) invalidArgument("endpoint", "of type string", endpoint);
    c.bucket = textIn(from, "bucket") || c.bucket;
    c.isVirtualHosted = strictBoolean(from, "virtualHostedStyle") ?? c.isVirtualHosted;
    c.sessionToken = textIn(from, "sessionToken") || c.sessionToken;
    manner.partSize = sizeIn(from, "pageSize") ?? manner.partSize;
    manner.partSize = sizeIn(from, "partSize") ?? manner.partSize;
    manner.queueSize = Math.min(within(int32In(from, "queueSize") ?? manner.queueSize, "queueSize", 1, null), 255);
    manner.retries = within(int32In(from, "retry") ?? manner.retries, "retry", 0, 255);
    this.acl = choiceIn(from, "acl", ACLS) || this.acl;
    this.storageClass = choiceIn(from, "storageClass", CLASSES) || this.storageClass;
    this.disposition = fieldIn(from, "contentDisposition");
    this.type = fieldIn(from, "type");
    this.encoding = fieldIn(from, "contentEncoding");
    this.requesterPays = strictBoolean(from, "requestPayer") ?? this.requesterPays;
  }

  errand(method: string, path: string): Errand {
    const errand = new Errand(method, path);
    errand.requesterPays = this.requesterPays;
    return errand;
  }

  /** For what says something about the object */
  describing(method: string, path: string, type: string): Errand {
    const errand = this.errand(method, path);
    [errand.type, errand.disposition, errand.encoding] = [type, this.disposition, this.encoding];
    [errand.acl, errand.storageClass] = [this.acl, this.storageClass];
    return errand;
  }

  get bucket(): string {
    const { bucket, endpoint, isVirtualHosted } = this.credentials;
    return (isVirtualHosted ? bucketIn(endpoint) : null) ?? bucket;
  }

  printMembers(to: Printer): void {
    const c = this.credentials;
    const text = (name: string, value: string): void => {
      to.line("<r>" + name + '<d>:<r> "');
      to.tinted("\x1b[1m", value);
      to.out.add('"');
      to.comma();
    };
    const number = (name: string, value: int): void => {
      to.line("<r>" + name + "<d>:<r> ");
      to.value(value);
    };
    text("endpoint", c.endpoint || (c.isVirtualHosted ? "https://<bucket>.s3.<region>.amazonaws.com" : "https://s3.<region>.amazonaws.com"));
    text("region", c.region || regionOf(c.endpoint));
    if (c.accessKeyId !== "") text("accessKeyId", "[REDACTED]");
    if (c.secretAccessKey !== "") text("secretAccessKey", "[REDACTED]");
    if (c.sessionToken !== "") text("sessionToken", "[REDACTED]");
    if (this.acl !== "") text("acl", this.acl);
    number("partSize", this.manner.partSize);
    to.comma();
    number("queueSize", this.manner.queueSize);
    to.comma();
    number("retry", this.manner.retries);
  }
}
