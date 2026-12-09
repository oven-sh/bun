"use dough";
// What resolv.conf, services and the environment say
import { getenv } from "dough";
import { readFileSync } from "node:fs";
import { Address, Family, literalAddress } from "../net/address.ts";
import { lowered } from "../net/ascii.ts";
import { inPlaceOf } from "../sys/preloaded.ts";

function textOf(path: string): string {
  try {
    const other = inPlaceOf("fopen");
    if (other !== null) return new TextDecoder("utf-8", { ignoreBOM: true }).decode(other.contentsOf(path) ?? new Uint8Array(0));
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const wordsIn = (line: string): Gc<string[]> => wordsOf(line.split("#")[0].split(";")[0]);

/** The words of each line */
export function linesOf(path: string): Gc<string[]>[] {
  return textOf(path).split("\n").map<Gc<string[]>>(wordsIn);
}

function variable(name: string): string | undefined {
  try {
    return getenv(name);
  } catch {
    return undefined;
  }
}

function wordsOf(text: string): string[] {
  return text
    .replaceAll("\t", " ")
    .replaceAll("\r", " ")
    .split(" ")
    .filter(word => word !== "");
}

function listIn(words: string[]): string[] {
  return wordsOf(words.join(" ").replaceAll(",", " "));
}

/** It may have a port. */
function serverAt(word: string): Address | null {
  const end = word.startsWith("[") ? word.indexOf("]") + 1 : word.split(":").length === 2 ? word.indexOf(":") : word.length;
  const ip = word.startsWith("[") ? word.slice(1, Math.max(end - 1, 1)) : word.slice(0, end), port = Number(word.slice(end + 1));
  if ((end < word.length && word[end] !== ":") || !(port >= 0 && port < 65536)) return null;
  const address = Address.parse(ip, (port | 0) & 0xffff || 53);
  if (address?.family !== Family.V6 || address.bytes[8] !== 254 || address.bytes[9] < 128) return address;
  return address.bytes[9] < 192 && address.zone !== 0 ? address : null;
}

export class Settings {
  readonly servers: Address[] = [];
  domains: string[] = [];
  /** A name with so many dots is first tried as it is. */
  dots = 1;
  timeout: number;
  tries: int;
  prefersStreams = false;
  namesServers = true;
  private needsDomain = false;

  /** As Bun's resolver reads them, or else the C library */
  constructor(private readonly isOwn: boolean) {
    this.timeout = isOwn ? 2000 : 5000;
    this.tries = isOwn ? 4 : 2;
    for (const line of textOf("/etc/resolv.conf").split("\n")) {
      const words = isOwn ? wordsIn(line) : wordsOf(line.startsWith(" ") || line.startsWith("\t") ? "" : line), what = words.at(0), rest = words.slice(1);
      if (rest.length === 0) continue;
      if (what === "nameserver") this.add(isOwn ? listIn(rest).map<Address | null>(serverAt) : [literalAddress(rest[0], 53)]);
      if (what === "search" || (what === "domain" && !(isOwn && this.domains.length > 0))) this.search(rest);
      if (what === "options") this.take(rest);
    }
    const domains = variable("LOCALDOMAIN");
    if (domains !== undefined && !(isOwn && domains === "")) this.search(wordsOf(domains));
    this.take(wordsOf(variable("RES_OPTIONS") ?? ""));
    this.namesServers = this.servers.length > 0;
    if (!this.namesServers) this.servers.push(Address.parse("127.0.0.1", 53)!);
  }

  private add(all: (Address | null)[]): void {
    for (const each of all) {
      if (each === null) continue;
      const isNew = !this.servers.some(other => other.ip === each.ip && other.port === each.port);
      if (this.isOwn ? isNew : this.servers.length < 3) this.servers.push(each);
    }
  }

  private search(words: string[]): void {
    this.domains = (this.isOwn ? listIn(words) : words.slice()).map(domain => (domain.startsWith(".") ? domain.slice(1) : domain));
  }

  private take(options: string[]): void {
    for (const option of options) {
      const [name, value] = (option + ":").split(":");
      const n = Number(value) | 0;
      if (name === "ndots" && (!this.isOwn || Number(value) >= 0)) this.dots = Math.min(Math.max(n, 0), 15);
      if ((name === "timeout" || (name === "retrans" && this.isOwn)) && n > 0) this.timeout = Math.min(n, this.isOwn ? 5 : 30) * 1000;
      if (name === "attempts" && n > 0 && !this.isOwn) this.tries = Math.min(n, 5);
      if (name === "use-vc" || (name === "usevc" && this.isOwn)) this.prefersStreams = true;
      if (name === "no-tld-query" && !this.isOwn) this.needsDomain = true;
    }
  }

  isTriedFirst(name: string): boolean {
    return name.split(".").length > this.dots;
  }

  /** What to ask for, in turn */
  candidates(name: string): string[] {
    if (name.endsWith(".")) return [name];
    const path = name.includes(".") ? undefined : variable("HOSTALIASES");
    const alias = path === undefined ? undefined : linesOf(path).find(words => words.length > 1 && lowered(words[0]) === lowered(name));
    if (alias !== undefined) return [alias[1]];
    const longer = this.domains.map(domain => (domain === "" ? name : name + "." + domain));
    if (this.isTriedFirst(name)) return [...new Set<string>([name, ...longer])];
    return this.needsDomain && !name.includes(".") && longer.length > 0 ? longer : [...new Set<string>([...longer, name])];
  }
}

/** Empty if it has no name */
export function serviceAt(port: u16): string {
  const text = textOf("/etc/services") + "\n", wanted = port + "/tcp";
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + 1)) {
    const words = wordsIn(text.slice(text.lastIndexOf("\n", at) + 1, text.indexOf("\n", at)));
    if (words.length > 1 && words[1] === wanted) return words[0];
  }
  return "";
}

/** The first is what it is called. */
export function namesInHosts(address: Address): string[] {
  return linesOf("/etc/hosts")
    .filter(words => words.length > 1 && !words[0].includes("%") && Address.parse(words[0], 0)?.ip === address.ip)
    .flatMap<string>(words => words.slice(1));
}
