"use dough";
// AWS Signature Version 4, for S3
import { declassify, latin1 } from "dough";
import { Digest, digestOf, Hmac } from "../crypto/hash.ts";
import { httpDate } from "../http/status.ts";
import { bytesIn, bytewise } from "../net/bytewise.ts";

const HEX = "0123456789abcdef";
const UPPER_HEX = "0123456789ABCDEF";
const UNSIGNED = "UNSIGNED-PAYLOAD";
const MONTHS = "JanFebMarAprMayJunJulAugSepOctNovDec";
const LONGEST = 4096;
const METHODS = ["GET", "POST", "PUT", "DELETE", "HEAD"];

export const enum Flaw {
  None,
  Credentials,
  Method,
  Path,
  Endpoint,
  SessionToken,
  Signature,
}

function hex(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += HEX[byte >> 4] + HEX[byte & 15];
  return text;
}

function escapedBytes(text: string, keepsSlashes: boolean): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i) & 255, letter = c | 32;
    if ((letter >= 97 && letter <= 122) || (c >= 48 && c <= 57) || c === 45 || c === 46 || c === 95 || c === 126) out += text[i];
    else if (keepsSlashes && (c === 47 || c === 92)) out += "/";
    else out += "%" + UPPER_HEX[c >> 4] + UPPER_HEX[c & 15];
  }
  return out;
}

export function escaped(text: string): string {
  return escapedBytes(bytewise(text), false);
}

function withoutSlashes(name: string): string {
  let start = 0, end = name.length;
  while (start < end && "/\\".includes(name[start])) start++;
  while (end > start && "/\\".includes(name[end - 1])) end--;
  return name.slice(start, end);
}

export function breaksField(text: string): boolean {
  return text.includes("\r") || text.includes("\n") || text.includes("\0");
}

function afterSlash(endpoint: string, end: int): string {
  const start = endpoint.indexOf("/");
  return endpoint.slice(start < end ? start + 1 : 0, end);
}

export function bucketIn(endpoint: string): string | null {
  if (endpoint.includes(".amazonaws.com")) return endpoint.includes(".s3.") ? afterSlash(endpoint, endpoint.indexOf(".s3.")) : null;
  const at = endpoint.indexOf(".r2.cloudflarestorage.com"), end = endpoint.indexOf(".");
  return at < 0 || (end > 0 && at === end) ? null : afterSlash(endpoint, end);
}

export function regionOf(endpoint: string): string {
  if (endpoint === "") return "us-east-1";
  const start = endpoint.indexOf("s3."), end = endpoint.indexOf(".amazonaws.com");
  if (endpoint.endsWith(".r2.cloudflarestorage.com") || start < 0 || end < 0) return "auto";
  return start + 3 <= end ? endpoint.slice(start + 3, end) : "us-east-1";
}

function mac(key: Uint8Array, text: string): Uint8Array {
  const made = new Hmac(Digest.Sha256, key);
  made.update(bytesIn(text));
  return declassify(made.finish()).slice();
}

/** The key of the day */
class Derived {
  constructor(
    readonly from: string,
    readonly key: Uint8Array,
  ) {}
}
let derived: Derived | null = null;

function keyFor(secret: string, day: string, region: string): Derived {
  const from = latin1(digestOf(Digest.Sha256, bytesIn(day + "\0" + region + "\0" + secret))), known = derived;
  if (known !== null && known.from === from) return known;
  return (derived = new Derived(from, mac(mac(mac(mac(bytesIn("AWS4" + secret), day), region), "s3"), "aws4_request")));
}

/** What is asked of S3. What is empty is left out. */
export class Errand {
  /** With the question mark */
  query = "";
  disposition = "";
  type = "";
  encoding = "";
  acl = "";
  storageClass = "";
  requesterPays = false;
  mayLackKey = false;

  constructor(
    readonly method: string,
    readonly path: string,
  ) {}
}

export class Signed {
  url = "";
  /** Names and values, one after the other, bytewise */
  fields: string[] = [];

  constructor(readonly flaw: Flaw) {}
}

function pairs(all: string[], between: string, after: string): string {
  let text = "";
  for (let i = 0; i < all.length; i += 2) if (all[i + 1] !== "") text += all[i] + between + all[i + 1] + after;
  return text;
}

export class Credentials {
  accessKeyId = "";
  secretAccessKey = "";
  region = "";
  /** Without the scheme */
  endpoint = "";
  bucket = "";
  sessionToken = "";
  isInsecure = false;
  isVirtualHosted = false;

  copy(): Credentials {
    const c = new Credentials();
    [c.accessKeyId, c.secretAccessKey, c.sessionToken] = [this.accessKeyId, this.secretAccessKey, this.sessionToken];
    [c.region, c.endpoint, c.bucket] = [this.region, this.endpoint, this.bucket];
    [c.isInsecure, c.isVirtualHosted] = [this.isInsecure, this.isVirtualHosted];
    return c;
  }

  /** Empty if there is none */
  private hostIn(region: string, bucket: string): string {
    if (region === "" || escapedBytes(region, false) !== region || region.includes("~")) return "";
    if (!this.isVirtualHosted) return "s3." + region + ".amazonaws.com";
    return bucket === "" || bucket.includes("/") ? "" : bucket + ".s3." + region + ".amazonaws.com";
  }

  /** `expires`: in seconds, for a URL that says it all. 0: the signature goes in a field. */
  sign(errand: Errand, expires: int = 0): Signed {
    if (this.accessKeyId === "" || this.secretAccessKey === "") return new Signed(Flaw.Credentials);
    if (!METHODS.includes(errand.method)) return new Signed(Flaw.Method);
    const endpoint = bytewise(this.endpoint), region = bytewise(this.region) || regionOf(endpoint);
    let key = bytewise(errand.path), bucket = bytewise(this.bucket);
    if (key.startsWith("/") || key.startsWith("\\")) key = key.slice(1);
    if (!this.isVirtualHosted && bucket === "") {
      const end = key.includes("/") ? key.indexOf("/") : key.indexOf("\\");
      if (end < 0) return new Signed(Flaw.Path);
      [bucket, key] = [key.slice(0, end), key.slice(end + 1)];
    }
    key = escapedBytes(withoutSlashes(key), true);
    bucket = escapedBytes(withoutSlashes(bucket), true);
    if ((key === "" && !errand.mayLackKey) || key.length > 1024 || bucket.length > 63) return new Signed(Flaw.Path);
    const slash = endpoint.includes("/") ? endpoint.indexOf("/") : endpoint.length;
    const host = endpoint === "" ? this.hostIn(region, bucket) : endpoint.slice(0, slash);
    if (endpoint.length >= 2048 || (endpoint === "" && host === "")) return new Signed(Flaw.Endpoint);
    const path = endpoint.slice(slash) + (this.isVirtualHosted ? "/" : "/" + bucket + "/") + key;
    if (path.length > 1089) return new Signed(Flaw.Path);
    return expires > 0 ? this.signQuery(errand, expires, region, host, path) : this.signFields(errand, region, host, path);
  }

  /** Empty if it is too long */
  private signature(canonical: string, date: string, region: string): string {
    const secret = bytewise(this.secretAccessKey), day = date.slice(0, 8);
    const text = "AWS4-HMAC-SHA256\n" + date + "\n" + day + "/" + region + "/s3/aws4_request\n" + hex(digestOf(Digest.Sha256, bytesIn(canonical)));
    return Math.max(canonical.length, text.length, secret.length + 4) > LONGEST ? "" : hex(mac(keyFor(secret, day, region).key, text));
  }

  private signQuery(errand: Errand, expires: int, region: string, host: string, path: string): Signed {
    const date = dateNow(), token = escaped(this.sessionToken), disposition = escaped(errand.disposition), type = escaped(errand.type);
    if (token.length > 2048) return new Signed(Flaw.SessionToken);
    if (disposition.length > 512 || type.length > 256) return new Signed(Flaw.Signature);
    const scope = bytewise(this.accessKeyId) + "%2F" + date.slice(0, 8) + "%2F" + region + "%2Fs3%2Faws4_request";
    const first = ["X-Amz-Acl", errand.acl, "X-Amz-Algorithm", "AWS4-HMAC-SHA256", "X-Amz-Credential", scope, "X-Amz-Date", date];
    const before = pairs(first, "=", "&") + pairs(["X-Amz-Expires", String(expires), "X-Amz-Security-Token", token], "=", "&");
    const wanted = ["X-Amz-SignedHeaders", "host", "response-content-disposition", disposition, "response-content-type", type];
    const last = ["x-amz-request-payer", errand.requesterPays ? "requester" : "", "x-amz-storage-class", errand.storageClass];
    const after = pairs(wanted.concat(last), "=", "&").slice(0, -1);
    const signature = this.signature([errand.method, path, before + after, "host:" + host, "", "host", UNSIGNED].join("\n"), date, region);
    const signed = new Signed(signature === "" ? Flaw.Signature : Flaw.None);
    signed.url = (this.isInsecure ? "http://" : "https://") + host + path + "?" + before + "X-Amz-Signature=" + signature + "&" + after;
    return signed;
  }

  private signFields(errand: Errand, region: string, host: string, path: string): Signed {
    const date = dateNow(), token = bytewise(this.sessionToken), id = bytewise(this.accessKeyId), query = bytewise(errand.query);
    const disposition = bytewise(errand.disposition), encoding = bytewise(errand.encoding), payer = errand.requesterPays ? "requester" : "";
    const all = [
      ...["content-disposition", disposition, "content-encoding", encoding, "host", host, "x-amz-acl", errand.acl],
      ...["x-amz-content-sha256", UNSIGNED, "x-amz-date", date, "x-amz-request-payer", payer],
      ...["x-amz-security-token", token, "x-amz-storage-class", errand.storageClass],
    ];
    const names = all.filter((each, i) => i % 2 === 0 && all[i + 1] !== "").join(";");
    const signature = this.signature([errand.method, path, query.slice(1), pairs(all, ":", "\n"), names, UNSIGNED].join("\n"), date, region);
    if (signature === "" || [query, disposition, encoding, token, region, id, host].some(breaksField)) return new Signed(Flaw.Signature);
    const scope = id + "/" + date.slice(0, 8) + "/" + region + "/s3/aws4_request";
    const signed = new Signed(Flaw.None);
    signed.url = (this.isInsecure ? "http://" : "https://") + host + path + query;
    signed.fields = [
      ...["x-amz-content-sha256", UNSIGNED, "x-amz-date", date, "Host", host],
      ...["Authorization", "AWS4-HMAC-SHA256 Credential=" + scope + ", SignedHeaders=" + names + ", Signature=" + signature],
      ...["x-amz-acl", errand.acl, "x-amz-security-token", token, "x-amz-storage-class", errand.storageClass],
      ...["content-disposition", disposition, "content-encoding", encoding, "x-amz-request-payer", payer],
    ];
    return signed;
  }
}

function dateNow(): string {
  const date = httpDate(Date.now()), month = String(MONTHS.indexOf(date.slice(8, 11)) / 3 + 1).padStart(2, "0");
  return date.slice(12, 16) + month + date.slice(5, 7) + "T" + date.slice(17, 25).replaceAll(":", "") + "Z";
}
