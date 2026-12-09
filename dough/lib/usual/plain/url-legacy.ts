"use dough";
import { domainToASCII, fileURLToPath } from "node:url";
import { format as formatUrl } from "typed:url";

const WITH_SLASHES = /^(https?|ftp|gopher|file|wss?):?$/, WITHOUT_HOST = /^javascript:?$/, UNSAFE = /[\t\n\r "'<>\\^`{|}]/g;
const escaped = c => "%" + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0");

/** As in Bun, it passes for a `URLSearchParams`. */
function parseQuery(text) {
  const all = Object.create({ constructor: function URLSearchParams() {} });
  for (const [key, value] of new URLSearchParams(text)) all[key] = Object.hasOwn(all, key) ? [all[key], value].flat() : value;
  return all;
}

function isInvalid(input) {
  return Object.assign($$coded("TypeError", "ERR_INVALID_URL", "Invalid URL"), { input });
}

export function Url() {
  for (const name of ["protocol", "slashes", "auth", "host", "port", "hostname", "hash", "search", "query", "pathname", "path", "href"]) this[name] = null;
}

function takeQuery(url, search, parses) {
  url.search = search;
  url.query = parses ? parseQuery(search.slice(1)) : search.slice(1);
}

let hasWarned = false, hasWarnedOfPort = false;

function takeHost(url, rest, input) {
  const end = rest.search(/[#/?]/), at = rest.slice(0, end < 0 ? rest.length : end).lastIndexOf("@");
  if (at >= 0) url.auth = decodeURIComponent(rest.slice(0, at).replace(/[\t\n\r]/g, ""));
  const after = rest.slice(at + 1), head = after.slice(0, end < 0 ? after.length : end - at - 1).replace(/[\t\n\r]/g, ""), odd = head.search(/[ "%';<>\\^`{|}]/);
  url.host = odd < 0 ? head : head.slice(0, odd);
  rest = head.slice(url.host.length) + (end < 0 ? "" : rest.slice(end));
  url.parseHost();
  let name = url.hostname ?? "";
  const isLong = name[0] === "[" && name.at(-1) === "]", colon = isLong ? -1 : name.indexOf(":");
  if (isLong && /[\0\t\n\r #%/<>?@\\^|]/.test(name)) throw isInvalid(input);
  if (colon >= 0 && !hasWarnedOfPort) $$deprecated(`The URL ${input} is invalid. Future versions of Node.js will throw an error.`, "DEP0170");
  if (colon >= 0) (rest = "/" + name.slice(colon) + rest), (name = name.slice(0, colon)), (hasWarnedOfPort = true);
  url.hostname = name.length > 255 ? "" : name.toLowerCase();
  if (!isLong && url.hostname !== "") {
    if (/[^\0-\x7f]|xn--/.test(url.hostname)) url.hostname = domainToASCII(url.hostname);
    if (url.hostname === "" || /[\0\t\n\r #%/:<>?@[\\\]^|]/.test(url.hostname)) throw isInvalid(input);
  }
  url.host = url.hostname + (url.port ? ":" + url.port : "");
  if (isLong) url.hostname = url.hostname.slice(1, -1);
  return isLong && rest[0] !== "/" ? "/" + rest : rest;
}

Url.prototype = {};

Url.prototype.parse = function parse(input, parsesQuery, slashesMeanHost) {
  if (typeof input !== "string") $$mustBe("url", "of type string", input);
  const trimmed = input.replace(/^[\0- \xa0\ufeff]+|[\0- \xa0\ufeff]+$/g, ""), split = trimmed.search(/[#?]/);
  let rest = split < 0 ? trimmed.replaceAll("\\", "/") : trimmed.slice(0, split).replaceAll("\\", "/") + trimmed.slice(split);
  const simple = slashesMeanHost || rest.includes("#") || rest.slice(0, split < 0 ? rest.length : split).includes("@") ? null : /^(\/\/?(?!\/)[^?\s]*)(\?[^\s]*)?$/.exec(rest);
  if (simple) {
    this.path = this.href = rest;
    this.pathname = simple[1];
    if (simple[2]) takeQuery(this, simple[2], parsesQuery);
    else if (parsesQuery) this.query = { __proto__: null };
    return this;
  }
  const written = /^[a-z0-9.+-]+:/i.exec(rest)?.[0], protocol = written?.toLowerCase();
  if (written) (this.protocol = protocol), (rest = rest.slice(written.length));
  const hasSlashes = (slashesMeanHost || written || /^\/\/[^@/]+@[^@/]+/.test(rest)) && rest.startsWith("//"), isHostless = WITHOUT_HOST.test(protocol ?? "");
  if (hasSlashes && !isHostless) (rest = rest.slice(2)), (this.slashes = true);
  if (!isHostless && (hasSlashes || (written && !WITH_SLASHES.test(written)))) rest = takeHost(this, rest, input);
  if (!isHostless) rest = rest.replace(UNSAFE, escaped);
  const hash = rest.indexOf("#");
  if (hash >= 0) (this.hash = rest.slice(hash)), (rest = rest.slice(0, hash));
  const question = rest.indexOf("?");
  if (question >= 0) takeQuery(this, rest.slice(question), parsesQuery), (rest = rest.slice(0, question));
  else if (parsesQuery) this.query = { __proto__: null };
  if (rest) this.pathname = rest;
  if (WITH_SLASHES.test(protocol ?? "") && this.hostname && !this.pathname) this.pathname = "/";
  if (this.pathname || this.search) this.path = (this.pathname || "") + (this.search || "");
  this.href = this.format();
  return this;
};

Url.prototype.format = function format() {
  const auth = this.auth ? encodeURIComponent(this.auth).replaceAll("%3A", ":") + "@" : "", hostname = this.hostname;
  let { protocol, pathname, hash, search, host } = this;
  if (host) host = auth + host;
  else if (hostname) host = auth + (hostname.includes(":") && !(hostname[0] === "[" && hostname.at(-1) === "]") ? "[" + hostname + "]" : hostname) + (this.port ? ":" + this.port : "");
  else host = "";
  const query = this.query !== null && typeof this.query === "object" ? new URLSearchParams(Object.entries(this.query).map(([key, value]) => [key, `${value}`])).toString() : "";
  search = (search || (query && "?" + query)).replaceAll("#", "%23");
  protocol = !protocol ? "" : protocol.endsWith(":") ? protocol : protocol + ":";
  pathname = (pathname || "").replace(/[#?]/g, escaped);
  if (this.slashes || WITH_SLASHES.test(protocol)) {
    if (this.slashes || host) {
      if (pathname && pathname[0] !== "/") pathname = "/" + pathname;
      host = "//" + host;
    } else if (protocol.startsWith("file")) host = "//";
  }
  return protocol + host + pathname + (search && search[0] !== "?" ? "?" : "") + search + (!hash ? "" : hash[0] === "#" ? hash : "#" + hash);
};

Url.prototype.resolve = function resolve(relative) {
  return this.resolveObject(parse(relative, false, true)).format();
};

function finished(url) {
  url.href = url.format();
  return url;
}

function withPath(url) {
  if (url.pathname !== null || url.search !== null) url.path = (url.pathname || "") + (url.search || "");
  return url;
}

function splitAuth(url) {
  const at = url.host?.indexOf("@") > 0 ? url.host.split("@") : null;
  if (at) (url.auth = at.shift()), (url.host = url.hostname = at.shift());
}

function withOtherProtocol(made, relative) {
  if (!WITH_SLASHES.test(relative.protocol)) return finished(Object.assign(made, relative));
  made.protocol = relative.protocol;
  made.pathname = relative.pathname;
  if (!relative.host && !/^file:?$/.test(relative.protocol)) {
    const parts = (relative.pathname || "").split("/");
    while (parts.length > 0 && !(relative.host = parts.shift()));
    relative.host ||= "";
    relative.hostname ||= "";
    if (parts[0] !== "") parts.unshift("");
    if (parts.length < 2) parts.unshift("");
    made.pathname = parts.join("/");
  }
  Object.assign(made, { search: relative.search, query: relative.query, host: relative.host || "", auth: relative.auth, hostname: relative.hostname || relative.host, port: relative.port });
  if (made.pathname || made.search) made.path = (made.pathname || "") + (made.search || "");
  made.slashes ||= relative.slashes;
  return finished(made);
}

/** What stands for a host in `mailto:a@b` goes to the beginning of the path. */
function intoPath(url, parts) {
  if (url.host && parts[0] === "") parts[0] = url.host;
  else if (url.host) parts.unshift(url.host);
}

Url.prototype.resolveObject = function resolveObject(relative) {
  if (typeof relative === "string") relative = new Url().parse(relative, false, true);
  const made = Object.assign(new Url(), this, { hash: relative.hash });
  if (relative.href === "") return finished(made);
  if (relative.slashes && !relative.protocol) {
    Object.assign(made, relative, { protocol: made.protocol });
    if (WITH_SLASHES.test(made.protocol ?? "") && made.hostname && !made.pathname) made.path = made.pathname = "/";
    return finished(made);
  }
  if (relative.protocol && relative.protocol !== made.protocol) return withOtherProtocol(made, relative);
  const isAbsolute = relative.host || relative.pathname?.[0] === "/", staysBelowRoot = isAbsolute || made.pathname?.[0] === "/" || (made.host && relative.pathname);
  const added = relative.pathname ? relative.pathname.split("/") : [], isBare = made.protocol && !WITH_SLASHES.test(made.protocol);
  let parts = made.pathname ? made.pathname.split("/") : [], beginsAtRoot = staysBelowRoot;
  if (isBare) {
    intoPath(made, parts);
    Object.assign(made, { hostname: "", port: null, host: "" });
    if (relative.protocol) {
      intoPath(relative, added);
      relative.hostname = relative.port = relative.host = made.auth = null;
    }
    beginsAtRoot &&= added[0] === "" || parts[0] === "";
  }
  if (isAbsolute) {
    if (relative.host || relative.host === "") {
      if (made.host !== relative.host) made.auth = null;
      made.host = relative.host;
      made.port = relative.port;
    }
    if (relative.hostname || relative.hostname === "") {
      if (made.hostname !== relative.hostname) made.auth = null;
      made.hostname = relative.hostname;
    }
    parts = added;
  } else if (added.length > 0) parts = parts.slice(0, -1).concat(added);
  else if (relative.search != null && isBare) (made.hostname = made.host = parts.shift()), splitAuth(made);
  if (isAbsolute || added.length > 0 || relative.search != null) (made.search = relative.search), (made.query = relative.query);
  if (!isAbsolute && added.length === 0 && relative.search != null) return finished(withPath(made));
  if (parts.length === 0) return finished(Object.assign(made, { pathname: null, path: made.search ? "/" + made.search : null }));
  const last = parts.at(-1), endsInSlash = last === "" || ((made.host || relative.host || parts.length > 1) && (last === "." || last === "..")), kept = [];
  let up = 0;
  for (const part of parts.reverse()) {
    if (part === "..") up++;
    else if (part !== "." && up > 0) up--;
    else if (part !== ".") kept.unshift(part);
  }
  if (!beginsAtRoot && !staysBelowRoot) while (up-- > 0) kept.unshift("..");
  if (beginsAtRoot && kept[0] !== "" && kept[0]?.[0] !== "/") kept.unshift("");
  if (endsInSlash && !kept.join("/").endsWith("/")) kept.push("");
  const isAtRoot = kept[0] === "" || kept[0]?.[0] === "/";
  if (isBare) (made.hostname = made.host = isAtRoot || kept.length === 0 ? "" : kept.shift()), splitAuth(made);
  if ((beginsAtRoot || (made.host && kept.length > 0)) && !isAtRoot) kept.unshift("");
  made.pathname = kept.length === 0 ? (made.path = null) : kept.join("/");
  withPath(made);
  made.auth = relative.auth || made.auth;
  made.slashes ||= relative.slashes;
  return finished(made);
};

Url.prototype.parseHost = function parseHost() {
  const port = /:[0-9]*$/.exec(this.host)?.[0] ?? "", host = this.host.slice(0, this.host.length - port.length);
  if (port.length > 1) this.port = port.slice(1);
  if (host) this.hostname = host;
};

export function parse(url, parsesQuery, slashesMeanHost) {
  if (!hasWarned) $$deprecated("`url.parse()` behavior is not standardized and prone to errors that have security implications. Use the WHATWG URL API instead. CVEs are not issued for `url.parse()` vulnerabilities.", "DEP0169");
  hasWarned = true;
  return url instanceof Url ? url : new Url().parse(url, parsesQuery, slashesMeanHost);
}

export function format(url, options) {
  if (typeof url === "string") return parse(url).format();
  if (typeof url !== "object" || url === null) $$mustBe("urlObject", "one of type object or string", url);
  return url instanceof URL ? formatUrl(url, options) : Url.prototype.format.call(url);
}

export function resolve(from, to) {
  return parse(from, false, true).resolve(to);
}

export function resolveObject(from, to) {
  return from ? parse(from, false, true).resolveObject(to) : to;
}

export function fileURLToPathBuffer(url, options) {
  return Buffer.from(fileURLToPath(url, options));
}
