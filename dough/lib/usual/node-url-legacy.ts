// plain/url-legacy.ts is the same for programs without types.
import { $textAsked } from "./asked.ts";
import { Buffer } from "./bytes.ts";
import { $CodedTypeError, $mustBe } from "./coded.ts";
import { domainToASCII, fileURLToPath, format as formatUrl } from "./node-url.ts";
import { decodeURIComponent, encodeURIComponent } from "./uri.ts";
import { URL, URLSearchParams } from "./url.ts";
import { $warn } from "./warnings.ts";

type Text = string | null;

let hasWarned = false, hasWarnedOfPort = false;

function wantsSlashes(protocol: Text): boolean {
  return ["http", "https", "ftp", "gopher", "file", "ws", "wss"].some(it => protocol === it || protocol === it + ":");
}

function find(text: string, isIt: (c: string) => boolean, from: int = 0): int {
  for (let i = from; i < text.length; i++) if (isIt(text[i])) return i;
  return -1;
}

function findAny(text: string, of: string): int {
  return find(text, c => of.includes(c));
}

function escaped(text: string, of: string): string {
  return [...text].map(c => (of.includes(c) ? "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0") : c)).join("");
}

function withoutBreaks(text: string): string {
  return [...text].filter(c => !"\t\n\r".includes(c)).join("");
}

function isBlank(c: string): boolean {
  return c <= " " || c === "\xa0" || c === "\ufeff";
}

class Invalid extends $CodedTypeError {
  constructor(public input: string) {
    super("ERR_INVALID_URL", "Invalid URL");
  }
}

function textAt(url, name): Text {
  const it = name in url ? url[name] : null;
  return it ? $textOf(it) : null;
}

function queryOf(url): string {
  if (!("query" in url)) return "";
  return $asMade(url.query, (it): string => {
    if (it == null || typeof it !== "object") return "";
    const all = new URLSearchParams();
    for (const [key, value] of Object.entries(it)) all.append(key, `${value}`);
    return all.toString();
  });
}

function written(url): string {
  const given = textAt(url, "auth"), auth = given ? encodeURIComponent(given).replaceAll("%3A", ":") + "@" : "", hostname = textAt(url, "hostname"), port = textAt(url, "port"), hash = textAt(url, "hash");
  const hasSlashes = "slashes" in url && !!url.slashes, query = queryOf(url), search = (textAt(url, "search") ?? (query && "?" + query)).replaceAll("#", "%23"), scheme = textAt(url, "protocol") ?? "";
  const protocol = scheme === "" || scheme.endsWith(":") ? scheme : scheme + ":";
  let host = textAt(url, "host") ?? "", pathname = escaped(textAt(url, "pathname") ?? "", "#?");
  if (host) host = auth + host;
  else if (hostname) host = auth + (hostname.includes(":") && !(hostname.startsWith("[") && hostname.endsWith("]")) ? "[" + hostname + "]" : hostname) + (port ? ":" + port : "");
  if (hasSlashes || wantsSlashes(protocol)) {
    if (hasSlashes || host) {
      if (pathname && !pathname.startsWith("/")) pathname = "/" + pathname;
      host = "//" + host;
    } else if (protocol.startsWith("file")) host = "//";
  }
  return protocol + host + pathname + (search && !search.startsWith("?") ? "?" : "") + search + (!hash ? "" : hash.startsWith("#") ? hash : "#" + hash);
}

class Url {
  protocol: Text = null;
  slashes: boolean | null = null;
  auth: Text = null;
  host: Text = null;
  port: Text = null;
  hostname: Text = null;
  hash: Text = null;
  search: Text = null;
  query: Text = null;
  pathname: Text = null;
  path: Text = null;
  href: string = "";

  private $hasMore(): void {}

  $calledAs(): string {
    return "Object";
  }

  $take(from: Url): void {
    [this.protocol, this.auth, this.host, this.port, this.hostname, this.hash, this.search, this.pathname, this.path] = [from.protocol, from.auth, from.host, from.port, from.hostname, from.hash, from.search, from.pathname, from.path];
    this.slashes = from.slashes;
    this.href = from.href;
  }

  format(): string {
    return written(this);
  }

  resolve(relative: string): string {
    return resolved(this, noted(relative, true)).format();
  }
}

export type UrlWithStringQuery = Url;

function takeHost(url: Url, text: string, input: string): string {
  const end = findAny(text, "#/?"), at = text.slice(0, end < 0 ? text.length : end).lastIndexOf("@");
  if (at >= 0) url.auth = decodeURIComponent(withoutBreaks(text.slice(0, at)));
  const after = text.slice(at + 1), head = withoutBreaks(after.slice(0, end < 0 ? after.length : end - at - 1)), odd = findAny(head, " \"%';<>\\^`{|}"), host = odd < 0 ? head : head.slice(0, odd);
  const last = host.lastIndexOf(":"), port = last >= 0 && find(host, c => c < "0" || c > "9", last + 1) < 0 ? host.slice(last) : "";
  let rest = head.slice(host.length) + (end < 0 ? "" : text.slice(end)), name = host.slice(0, host.length - port.length);
  if (port.length > 1) url.port = port.slice(1);
  const isLong = name.startsWith("[") && name.endsWith("]"), colon = isLong ? -1 : name.indexOf(":");
  if (isLong && findAny(name, "\0\t\n\r #%/<>?@\\^|") >= 0) throw new Invalid(input);
  if (colon >= 0 && !hasWarnedOfPort) $warn("DeprecationWarning", `The URL ${input} is invalid. Future versions of Node.js will throw an error.`, "DEP0170");
  if (colon >= 0) (rest = "/" + name.slice(colon) + rest), (name = name.slice(0, colon)), (hasWarnedOfPort = true);
  const isAscii = find(name, c => c > "\x7f") < 0;
  check(isAscii || !isLong);
  name = name.length > 255 ? "" : isAscii ? name.toLowerCase() : name;
  if (!isLong && name !== "") {
    if (!isAscii || name.includes("xn--")) name = domainToASCII(name);
    if (name === "" || findAny(name, "\0\t\n\r #%/:<>?@[\\]^|") >= 0) throw new Invalid(input);
  }
  url.host = name + (url.port ? ":" + url.port : "");
  url.hostname = isLong ? name.slice(1, -1) : name;
  return isLong && !rest.startsWith("/") ? "/" + rest : rest;
}

function takeQuery(url: Url, search: string): void {
  url.search = search;
  url.query = search.slice(1);
}

function namesSomeone(rest: string): boolean {
  const at = find(rest, c => c === "@" || c === "/", 2);
  return at > 2 && rest[at] === "@" && !"@/".includes(rest.slice(at + 1, at + 2));
}

function parsed(input: string, slashesMeanHost: boolean): Url {
  const url = new Url(), from = find(input, c => !isBlank(c));
  let to = input.length;
  while (to > 0 && isBlank(input[to - 1])) to--;
  const trimmed = input.slice(from < 0 ? to : from, to), found = findAny(trimmed, "#?"), split = found < 0 ? trimmed.length : found;
  let rest = trimmed.slice(0, split).replaceAll("\\", "/") + trimmed.slice(split);
  if (!slashesMeanHost && rest.startsWith("/") && !rest.startsWith("///") && !rest.includes("#") && !rest.slice(0, split).includes("@") && find(rest, c => c.trim() === "") < 0) {
    url.path = url.href = rest;
    url.pathname = rest.slice(0, split);
    if (found >= 0) takeQuery(url, rest.slice(split));
    return url;
  }
  const colon = find(rest, c => !((c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || ".+-".includes(c)));
  const scheme = colon > 0 && rest[colon] === ":" ? rest.slice(0, colon + 1) : "", protocol = scheme.toLowerCase();
  if (scheme) (url.protocol = protocol), (rest = rest.slice(scheme.length));
  const hasSlashes = rest.startsWith("//") && (slashesMeanHost || scheme !== "" || namesSomeone(rest)), isHostless = protocol === "javascript:";
  if (hasSlashes && !isHostless) (rest = rest.slice(2)), (url.slashes = true);
  if (!isHostless && (hasSlashes || (scheme !== "" && !wantsSlashes(scheme)))) rest = takeHost(url, rest, input);
  if (!isHostless) rest = escaped(rest, "\t\n\r \"'<>\\^`{|}");
  const hash = rest.indexOf("#");
  if (hash >= 0) (url.hash = rest.slice(hash)), (rest = rest.slice(0, hash));
  const question = rest.indexOf("?");
  if (question >= 0) takeQuery(url, rest.slice(question)), (rest = rest.slice(0, question));
  if (rest) url.pathname = rest;
  if (wantsSlashes(protocol) && url.hostname && !url.pathname) url.pathname = "/";
  if (url.pathname || url.search) url.path = (url.pathname ?? "") + (url.search ?? "");
  url.href = url.format();
  return url;
}

function noted(input: string, slashesMeanHost: boolean): Url {
  if (!hasWarned) $warn("DeprecationWarning", "`url.parse()` behavior is not standardized and prone to errors that have security implications. Use the WHATWG URL API instead. CVEs are not issued for `url.parse()` vulnerabilities.", "DEP0169");
  hasWarned = true;
  return parsed(input, slashesMeanHost);
}

function setHost(url: Url, host: Text): void {
  const parts = host !== null && host.indexOf("@") > 0 ? host.split("@") : null;
  if (parts !== null) url.auth = parts[0];
  url.host = url.hostname = parts === null ? host : parts[1];
}

function changeProtocol(made: Url, relative: Url): void {
  if (!wantsSlashes(relative.protocol)) return made.$take(relative);
  made.protocol = relative.protocol;
  made.pathname = relative.pathname;
  if (!relative.host && relative.protocol !== "file:") {
    const parts = (relative.pathname ?? "").split("/");
    while (parts.length > 0 && !(relative.host = parts.shift()!));
    if (parts.at(0) !== "") parts.unshift("");
    if (parts.length < 2) parts.unshift("");
    made.pathname = parts.join("/");
  }
  [made.search, made.host, made.auth, made.hostname, made.port] = [relative.search, relative.host ?? "", relative.auth, relative.hostname || relative.host, relative.port];
  made.slashes ||= relative.slashes;
}

/** What stands for a host in `mailto:a@b` goes to the beginning of the path. */
function intoPath(host: Text, parts: string[]): void {
  if (host && parts.at(0) === "") parts[0] = host;
  else if (host) parts.unshift(host);
}

function follow(made: Url, relative: Url): void {
  const isAbsolute = !!relative.host || relative.pathname?.startsWith("/") === true, staysBelowRoot = isAbsolute || made.pathname?.startsWith("/") === true || !!(made.host && relative.pathname);
  const added = relative.pathname ? relative.pathname.split("/") : [], isBare = !!made.protocol && !wantsSlashes(made.protocol);
  let parts = made.pathname ? made.pathname.split("/") : [], beginsAtRoot = staysBelowRoot;
  if (isBare) {
    intoPath(made.host, parts);
    [made.hostname, made.port, made.host] = ["", null, ""];
    if (relative.protocol) {
      intoPath(relative.host, added);
      relative.hostname = relative.port = relative.host = made.auth = null;
    }
    beginsAtRoot &&= added.at(0) === "" || parts.at(0) === "";
  }
  const hasPath = isAbsolute || added.length > 0;
  if (isAbsolute) {
    if (relative.host !== null) {
      if (made.host !== relative.host) made.auth = null;
      [made.host, made.port] = [relative.host, relative.port];
    }
    if (relative.hostname !== null) {
      if (made.hostname !== relative.hostname) made.auth = null;
      made.hostname = relative.hostname;
    }
    parts = added.slice();
  } else if (hasPath) parts = parts.slice(0, -1).concat(added);
  else if (relative.search !== null && isBare) setHost(made, parts.shift() ?? null);
  if (hasPath || relative.search !== null) made.search = relative.search;
  if (!hasPath && relative.search !== null) return;
  if (parts.length === 0) return void (made.pathname = null);
  const last = parts.at(-1), endsInSlash = last === "" || ((!!made.host || !!relative.host || parts.length > 1) && (last === "." || last === "..")), kept: string[] = [];
  let up = 0;
  for (const part of parts.reverse()) {
    if (part === "..") up++;
    else if (part !== "." && up > 0) up--;
    else if (part !== ".") kept.unshift(part);
  }
  if (!beginsAtRoot && !staysBelowRoot) while (up-- > 0) kept.unshift("..");
  if (beginsAtRoot && kept.at(0) !== "") kept.unshift("");
  if (endsInSlash && !kept.join("/").endsWith("/")) kept.push("");
  const isAtRoot = kept.at(0) === "";
  if (isBare) setHost(made, isAtRoot ? "" : (kept.shift() ?? ""));
  if ((beginsAtRoot || (made.host && kept.length > 0)) && !isAtRoot) kept.unshift("");
  made.pathname = kept.length === 0 ? null : kept.join("/");
  made.auth = relative.auth || made.auth;
  made.slashes ||= relative.slashes;
}

function resolved(from: Url, relative: Url): Url {
  const made = new Url();
  made.$take(from);
  made.hash = relative.hash;
  if (relative.href === "") return made;
  if (relative.slashes && !relative.protocol) {
    const { protocol } = made;
    made.$take(relative);
    made.protocol = protocol;
    if (wantsSlashes(protocol) && made.hostname && !made.pathname) made.pathname = "/";
  } else if (relative.protocol && relative.protocol !== made.protocol) changeProtocol(made, relative);
  else follow(made, relative);
  return made;
}

export function parse($url: string, parsesQuery?, slashesMeanHost?): Url {
  if (parsesQuery) $leaveClosed("This is there for programs without types");
  return noted($url, !!slashesMeanHost);
}

export function format<T>(given: T, options?): string {
  if ($isDynamic(given)) $leaveClosed("This is there for programs without types");
  return $asMade(given, (url): string => {
    if (typeof url === "string") return noted(url, false).format();
    if (typeof url !== "object" || url === null) $mustBe("urlObject", "one of type object or string", url);
    return url instanceof URL ? formatUrl(url, options) : written(url);
  });
}

export function resolve<F, T>(from: F, to: T): string {
  return noted($textAsked(from, "url") as string, true).resolve($textAsked(to, "url") as string);
}

export function fileURLToPathBuffer(url, options?): Buffer {
  return Buffer.from(fileURLToPath(url, options));
}
