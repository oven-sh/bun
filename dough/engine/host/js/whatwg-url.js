"use strict";
const errors = require("internal/errors");
const { URL, URLSearchParams, hostnameIn, idnaToASCII, idnaToUnicode, pathOf, ofPath } = binding.urls();
const { invalid, isText } = require("internal/declared");
const NONE = 4294967295;

Object.assign(URL, {
  createObjectURL(blob) {
    if (!binding.net().isBlob(blob)) throw invalid("object must be of type Blob or BuildArtifact");
    return require("internal/object-urls").create(blob);
  },
  revokeObjectURL(url) {
    if (arguments.length < 1) throw errors.ERR_MISSING_ARGS('"url" argument');
    if (!isText(url)) throw invalid("revokeObjectURL expects a string");
    require("internal/object-urls").revoke(`${url}`);
  },
});

/** For instances only */
function inspectWith(proto, getter, show) {
  const { get } = Object.getOwnPropertyDescriptor(proto, getter);
  const { anonymous } = {
    anonymous(depth, options) {
      try {
        get.call(this);
      } catch {
        return this;
      }
      return show(this, depth, options, require("internal/bun/util/inspect").inspect);
    },
  };
  Object.defineProperty(proto, Symbol.for("nodejs.util.inspect.custom"), { __proto__: null, value: anonymous, writable: true, configurable: true });
  require("internal/errors").arrange(proto, [Symbol.toStringTag]);
}

class URLContext {
  constructor({ href, protocol, username, password, hostname, port, pathname }) {
    const hasHost = href.startsWith("//", protocol.length);
    const [mark, query] = [href.indexOf("#"), href.split("#")[0].indexOf("?")];
    this.href = href;
    this.protocol_end = protocol.length;
    this.username_end = protocol.length + (hasHost ? 2 : 0) + username.length;
    this.host_start = this.username_end + (password === "" ? 0 : password.length + 1);
    this.host_end = this.host_start + +(username + password !== "") + hostname.length;
    this.pathname_start = (query >= 0 ? query : mark >= 0 ? mark : href.length) - pathname.length;
    this.search_start = query < 0 ? NONE : query;
    this.hash_start = mark < 0 ? NONE : mark;
    this.port = port === "" ? NONE : +port;
    this.scheme_type = { __proto__: null, "http:": 0, "https:": 2, "ws:": 3, "ftp:": 4, "wss:": 5, "file:": 6 }[protocol] ?? 1;
  }

  get hasPort() {
    return this.port !== NONE;
  }

  get hasSearch() {
    return this.search_start !== NONE;
  }

  get hasHash() {
    return this.hash_start !== NONE;
  }
}

const PARTS = "href origin protocol username password host hostname port pathname search searchParams hash".split(" ");
inspectWith(URL.prototype, "href", (url, depth, options, inspect) => {
  if (depth < 0) return url;
  const parts = Object.fromEntries(PARTS.map(name => [name, Reflect.get(URL.prototype, name, url)]));
  if (options?.showHidden) parts[Symbol("context")] = new URLContext(parts);
  return url.constructor.name + " " + inspect(parts, { ...options, depth: options?.depth == null ? null : options.depth - 1 });
});

inspectWith(URLSearchParams.prototype, "size", (params, depth, options, inspect) => {
  if (depth < 0) return options?.stylize?.("[Object]", "special") ?? "[Object]";
  const pairs = Array.from(URLSearchParams.prototype.entries.call(params), pair => pair.map(s => inspect(s, options)).join(" => "));
  const length = pairs.reduce((sum, pair) => sum + binding.stripANSI(pair).length + 2, -2);
  if (length > options?.breakLength) return `${params.constructor.name} {\n  ${pairs.join(",\n  ")} }`;
  return `${params.constructor.name} {${pairs.length ? ` ${pairs.join(", ")} ` : ""}}`;
});

function fileURLToPath(url) {
  const path = pathOf(url);
  if (path !== undefined) return path;
  if (typeof url === "string") url = URL.parse(url) ?? { __proto__: null };
  else if (!url?.href || !url.protocol) throw errors.ERR_INVALID_ARG_TYPE("path", "of type string or an instance of URL", url);
  if (url.protocol !== "file:") throw errors.ERR_INVALID_URL_SCHEME("file");
  if (url.hostname !== "") throw errors.ERR_INVALID_FILE_URL_HOST();
  if (/%2f/i.test(url.pathname)) throw errors.ERR_INVALID_FILE_URL_PATH();
  return decodeURIComponent(url.pathname);
}

const { resolve } = require("internal/paths");

function pathToFileURL(path) {
  errors.expectString(path, "path");
  const absolute = resolve(path);
  return ofPath(path.endsWith("/") && absolute !== "/" ? absolute + "/" : absolute);
}

function hostOf(args) {
  if (args.length < 1) throw errors.ERR_MISSING_ARGS('"domain" argument');
  return hostnameIn(`${args[0]}`);
}

const { domainToAscii } = {
  domainToAscii(domain) {
    return hostOf(arguments);
  },
};

module.exports = {
  URL,
  URLSearchParams,
  domainToASCII: domainToAscii,
  domainToUnicode(domain) {
    return idnaToUnicode(hostOf(arguments));
  },
  idnaToASCII,
  pathToFileURL,
  pathAsWritten: path => (path.startsWith("/") ? ofPath(path) : pathToFileURL(path)),
  fileURLToPath,
};
