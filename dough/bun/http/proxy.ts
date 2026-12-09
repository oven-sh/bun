"use dough";
"use on demand";
import { latin1, TextBuilder } from "dough";
import { before, lowered } from "../net/ascii.ts";
import { parse4, parse6 } from "../net/address.ts";
import { Bytes, Queue } from "../net/queue.ts";
import { base64 } from "../websocket/handshake.ts";
import { Fields, HOST, named, valueOf, writeField } from "./fields.ts";
import { Parts, percentDecoded } from "./url.ts";

const PROXY_AUTHORIZATION = named("proxy-authorization");
const PROXY_CONNECTION = named("proxy-connection");

/** An address of IPv4 that is dressed up as one of IPv6 counts as what it is. */
function addressOf(text: string): Uint8Array | null {
  const bytes = parse4(text) ?? parse6(text);
  return bytes !== null && bytes.length === 16 && latin1(bytes.subarray(0, 12)) === "\0\0\0\0\0\0\0\0\0\0\xff\xff" ? bytes.slice(12) : bytes;
}

function digits(text: string): number {
  for (let i = 0; i < text.length; i++) if (text[i] < "0" || text[i] > "9") return NaN;
  return text === "" ? NaN : Number(text);
}

function withoutBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function withoutDot(host: string): string {
  return host.endsWith(".") ? host.slice(0, -1) : host;
}

function sharePrefix(a: Uint8Array, b: Uint8Array, bits: number): boolean {
  if (a.length !== b.length || !(bits >= 0 && bits <= a.length * 8)) return false;
  for (let i = 0; i < bits; i++) if (((a[i >> 3] ^ b[i >> 3]) & (128 >> (i & 7))) !== 0) return false;
  return true;
}

function isInBlock(block: string, ip: Uint8Array): boolean {
  const slash = block.indexOf("/");
  const written = withoutBrackets(block.slice(0, slash));
  const network = addressOf(written);
  return network !== null && sharePrefix(network, ip, digits(block.slice(slash + 1)) - (network.length === 4 && written.includes(":") ? 96 : 0));
}

function matches(entry: string, host: string, ip: Uint8Array | null, port: u16): boolean {
  if (entry.includes("/")) return ip !== null && isInBlock(entry, ip);
  const close = entry.startsWith("[") ? entry.indexOf("]") : -1;
  const colon = close >= 0 ? (entry.startsWith(":", close + 1) ? close + 1 : -1) : entry.indexOf(":") === entry.lastIndexOf(":") ? entry.indexOf(":") : -1;
  if (colon >= 0 && digits(entry.slice(colon + 1)) !== port) return false;
  const given = close >= 0 ? entry.slice(1, close) : colon >= 0 ? entry.slice(0, colon) : entry;
  const name = lowered(withoutDot(given.slice(given.startsWith("*.") ? 2 : given.startsWith(".") ? 1 : 0)));
  if (ip === null) return name !== "" && (host === name || host.endsWith("." + name));
  const other = addressOf(name);
  return other !== null && sharePrefix(other, ip, ip.length * 8);
}

/** `list` is as in `NO_PROXY`. */
export function isExempt(list: string, hostname: string, port: u16): boolean {
  const host = lowered(withoutDot(withoutBrackets(hostname)));
  if (list === "" || host === "") return false;
  const ip = addressOf(host);
  let entries = list;
  for (const separator of [",", "\t", "\r", "\n"]) entries = entries.replaceAll(separator, " ");
  return entries.split(" ").some(entry => entry === "*" || (entry !== "" && matches(entry, host, ip, port)));
}

function unlessBlank(v: string): string {
  return v === '""' || v === "''" ? "" : v;
}

/** `read` gives a variable of the environment. */
export function exemptionsBy(read: (name: Atom) => string): string {
  return unlessBlank(read("no_proxy")) || unlessBlank(read("NO_PROXY"));
}

/** Empty if there is none */
export function proxyNamedBy(read: (name: Atom) => string, isSecure: boolean): string {
  const own = unlessBlank(isSecure ? read("https_proxy") || read("HTTPS_PROXY") : read("http_proxy") || read("HTTP_PROXY"));
  const forAll = own === "" ? unlessBlank(read("all_proxy") || read("ALL_PROXY")) : "", scheme = lowered(before(forAll, "://"));
  return own || (!forAll.includes("://") || scheme === "http" || scheme === "https" ? forAll : "");
}

/** Empty if the URL has no credentials. */
export function basicAuthorization(url: Parts, isStrict: boolean = true): string {
  const both = url.user === "" && url.password === "" ? null : percentDecoded(url.user + ":" + url.password, isStrict);
  return both === null ? "" : "Basic " + base64(both);
}

export class Proxy {
  constructor(
    readonly url: Parts,
    readonly fields: Fields,
    readonly hasExemptions: boolean,
    private readonly hasStrictCredentials: boolean = true,
  ) {}

  /** The same for those that can stand in for each other */
  get key(): string {
    const all = new TextBuilder();
    all.add(this.url.href);
    for (const f of this.fields.sorted()) {
      all.add("\n" + f.name.lower + ":");
      all.add(f.value.text);
    }
    return all.finish();
  }

  writeFields(out: Queue): void {
    const authorization = basicAuthorization(this.url, this.hasStrictCredentials);
    if (authorization !== "" && !this.fields.has(PROXY_AUTHORIZATION)) writeField(out, PROXY_AUTHORIZATION.spelled, valueOf(authorization));
    this.fields.writeSortedTo(out, [], true);
  }

  /** What makes it open a tunnel */
  connectTo(target: Parts): Bytes {
    const out = new Queue();
    const where = target.hostname + ":" + target.port;
    out.addLatin1("CONNECT " + where + " HTTP/1.1\r\n");
    if (!this.fields.has(HOST)) out.addLatin1("Host: " + where + "\r\n");
    if (!this.fields.has(PROXY_CONNECTION)) out.addLatin1("Proxy-Connection: Keep-Alive\r\n");
    this.writeFields(out);
    out.addLatin1("\r\n");
    return new Bytes(out.take());
  }
}
