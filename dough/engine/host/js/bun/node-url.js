// From Bun's src/js/node/url by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_FILE_URL_HOST, $ERR_INVALID_FILE_URL_PATH, $ERR_INVALID_URI, $ERR_INVALID_URL, $ERR_INVALID_URL_SCHEME, $isObject, $toLength } = require("internal/node-natives");
var kept_path;
var { domainToASCII, domainToUnicode, idnaToASCII, isURL, urlToHttpOptions } = require("internal/bun/url"), { validateString, validateObject } = require("internal/bun/validators"), ObjectSetPrototypeOf = Object.setPrototypeOf;
function Url() {
  this.protocol = null, this.slashes = null, this.auth = null, this.host = null, this.port = null, this.hostname = null, this.hash = null, this.search = null, this.query = null, this.pathname = null, this.path = null, this.href = null;
}
Url.prototype = {};
var protocolPattern = /^([a-z0-9.+-]+:)/i, portPattern = /:[0-9]*$/, simplePathPattern = /^(\/\/?(?!\/)[^?\s]*)(\?[^\s]*)?$/, delims = ["<", ">", '"', "`", " ", "\r", `
`, "\t"], unwise = ["{", "}", "|", "\\", "^", "`"].concat(delims), autoEscape = ["'"].concat(unwise), forbiddenHostChars = /[\0\t\n\r #%/:<>?@[\\\]^|]/, forbiddenHostCharsIpv6 = /[\0\t\n\r #%/<>?@\\^|]/, hostnameMaxLen = 255, unsafeProtocol = {
  __proto__: null,
  javascript: !0,
  "javascript:": !0
}, hostlessProtocol = {
  __proto__: null,
  javascript: !0,
  "javascript:": !0
}, slashedProtocol = {
  __proto__: null,
  http: !0,
  https: !0,
  ftp: !0,
  gopher: !0,
  file: !0,
  ws: !0,
  wss: !0,
  "http:": !0,
  "https:": !0,
  "ftp:": !0,
  "gopher:": !0,
  "file:": !0,
  "ws:": !0,
  "wss:": !0
}, { isInsideNodeModules } = require("internal/bun/shared"), urlParseWarned = !1;
function urlParse(url, parseQueryString, slashesDenoteHost) {
  if (!urlParseWarned && !isInsideNodeModules(4))
    urlParseWarned = !0, process.emitWarning("`url.parse()` behavior is not standardized and prone to errors that have security implications. Use the WHATWG URL API instead. CVEs are not issued for `url.parse()` vulnerabilities.", "DeprecationWarning", "DEP0169");
  if ($isObject(url) && url instanceof Url)
    return url;
  var u = new Url;
  return u.parse(url, parseQueryString, slashesDenoteHost), u;
}
Url.prototype.parse = function parse(url, parseQueryString, slashesDenoteHost) {
  validateString(url, "url");
  let hasHash = !1, hasAt = !1, start = -1, end = -1, rest = "", lastPos = 0;
  for (let i = 0, inWs = !1, split = !1;i < url.length; ++i) {
    let code = url.charCodeAt(i), isWs = code < 33 || code === 160 /* NO_BREAK_SPACE */ || code === 65279 /* ZERO_WIDTH_NOBREAK_SPACE */;
    if (start === -1) {
      if (isWs)
        continue;
      lastPos = start = i;
    } else if (inWs) {
      if (!isWs)
        end = -1, inWs = !1;
    } else if (isWs)
      end = i, inWs = !0;
    if (!split)
      switch (code) {
        case 64 /* AT */:
          hasAt = !0;
          break;
        case 35 /* HASH */:
          hasHash = !0, split = !0;
          break;
        case 63 /* QUESTION_MARK */:
          split = !0;
          break;
        case 92 /* BACKWARD_SLASH */:
          if (i - lastPos > 0)
            rest += url.slice(lastPos, i);
          rest += "/", lastPos = i + 1;
          break;
      }
    else if (!hasHash && code === 35 /* HASH */)
      hasHash = !0;
  }
  if (start !== -1) {
    if (lastPos === start)
      if (end === -1)
        if (start === 0)
          rest = url;
        else
          rest = url.slice(start);
      else
        rest = url.slice(start, end);
    else if (end === -1 && lastPos < url.length)
      rest += url.slice(lastPos);
    else if (end !== -1 && lastPos < end)
      rest += url.slice(lastPos, end);
  }
  if (!slashesDenoteHost && !hasHash && !hasAt) {
    let simplePath = simplePathPattern.exec(rest);
    if (simplePath) {
      if (this.path = rest, this.href = rest, this.pathname = simplePath[1], simplePath[2])
        if (this.search = simplePath[2], parseQueryString)
          this.query = ObjectSetPrototypeOf(new URLSearchParams(this.search.slice(1)).toJSON(), null);
        else
          this.query = this.search.slice(1);
      else if (parseQueryString)
        this.search = null, this.query = Object.create(null);
      return this;
    }
  }
  var proto = protocolPattern.exec(rest);
  if (proto) {
    proto = proto[0];
    var lowerProto = proto.toLowerCase();
    this.protocol = lowerProto, rest = rest.substring(proto.length);
  }
  let slashes;
  if (slashesDenoteHost || proto || rest.match(/^\/\/[^@/]+@[^@/]+/)) {
    if (slashes = rest.substring(0, 2) === "//", slashes && !(proto && hostlessProtocol[lowerProto]))
      rest = rest.substring(2), this.slashes = !0;
  }
  if (!hostlessProtocol[lowerProto] && (slashes || lowerProto && !slashedProtocol[lowerProto])) {
    let hostEnd = -1, atSign = -1, nonHost = -1;
    for (let i = 0;i < rest.length; ++i) {
      switch (rest.charCodeAt(i)) {
        case 9 /* TAB */:
        case 10 /* LINE_FEED */:
        case 13 /* CARRIAGE_RETURN */:
          rest = rest.slice(0, i) + rest.slice(i + 1), i -= 1;
          break;
        case 32 /* SPACE */:
        case 34 /* DOUBLE_QUOTE */:
        case 37 /* PERCENT */:
        case 39 /* SINGLE_QUOTE */:
        case 59 /* SEMICOLON */:
        case 60 /* LEFT_ANGLE_BRACKET */:
        case 62 /* RIGHT_ANGLE_BRACKET */:
        case 92 /* BACKWARD_SLASH */:
        case 94 /* CIRCUMFLEX_ACCENT */:
        case 96 /* GRAVE_ACCENT */:
        case 123 /* LEFT_CURLY_BRACKET */:
        case 124 /* VERTICAL_LINE */:
        case 125 /* RIGHT_CURLY_BRACKET */:
          if (nonHost === -1)
            nonHost = i;
          break;
        case 35 /* HASH */:
        case 47 /* FORWARD_SLASH */:
        case 63 /* QUESTION_MARK */:
          if (nonHost === -1)
            nonHost = i;
          hostEnd = i;
          break;
        case 64 /* AT */:
          atSign = i, nonHost = -1;
          break;
      }
      if (hostEnd !== -1)
        break;
    }
    let authStart = 0;
    if (atSign !== -1)
      this.auth = decodeURIComponent(rest.slice(0, atSign)), authStart = atSign + 1;
    if (nonHost === -1)
      this.host = rest.slice(authStart), rest = "";
    else
      this.host = rest.slice(authStart, nonHost), rest = rest.slice(nonHost);
    if (this.parseHost(), typeof this.hostname !== "string")
      this.hostname = "";
    let hostname = this.hostname;
    var ipv6Hostname = isIpv6Hostname(this.hostname);
    if (!ipv6Hostname)
      rest = getHostname(this, rest, hostname, url);
    if (this.hostname.length > hostnameMaxLen)
      this.hostname = "";
    else
      this.hostname = this.hostname.toLowerCase();
    if (this.hostname !== "") {
      if (ipv6Hostname) {
        if (forbiddenHostCharsIpv6.test(this.hostname))
          throw $ERR_INVALID_URL(url);
      } else if (this.hostname = idnaToASCII(this.hostname), this.hostname === "" || forbiddenHostChars.test(this.hostname))
        throw $ERR_INVALID_URL(url);
    }
    var p = this.port ? ":" + this.port : "", h = this.hostname || "";
    if (this.host = h + p, this.href += this.host, ipv6Hostname) {
      if (this.hostname = this.hostname.slice(1, -1), rest[0] !== "/")
        rest = "/" + rest;
    }
  }
  if (!unsafeProtocol[lowerProto])
    for (var i = 0, l = autoEscape.length;i < l; i++) {
      var ae = autoEscape[i];
      if (rest.indexOf(ae) === -1)
        continue;
      var esc = encodeURIComponent(ae);
      if (esc === ae)
        esc = escape(ae);
      rest = rest.split(ae).join(esc);
    }
  var hash = rest.indexOf("#");
  if (hash !== -1)
    this.hash = rest.substring(hash), rest = rest.slice(0, hash);
  var qm = rest.indexOf("?");
  if (qm !== -1) {
    if (this.search = rest.substring(qm), this.query = rest.substring(qm + 1), parseQueryString) {
      let query = this.query;
      this.query = ObjectSetPrototypeOf(new URLSearchParams(query).toJSON(), null);
    }
    rest = rest.slice(0, qm);
  } else if (parseQueryString)
    this.search = null, this.query = Object.create(null);
  if (rest)
    this.pathname = rest;
  if (slashedProtocol[lowerProto] && this.hostname && !this.pathname)
    this.pathname = "/";
  let pathname = this.pathname, search;
  if (pathname || (search = this.search))
    this.path = (pathname || "") + ((search ?? this.search) || "");
  return this.href = this.format(), this;
};
var noEscapeAuth = new Int8Array([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  0,
  0,
  1,
  1,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  0,
  0,
  1,
  0,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  1,
  0,
  0,
  0,
  1,
  0
]), hexTable;
function getHexTable() {
  if (hexTable === void 0) {
    hexTable = Array(256);
    for (let i = 0;i < 256; ++i)
      hexTable[i] = "%" + ((i < 16 ? "0" : "") + i.toString(16)).toUpperCase();
  }
  return hexTable;
}
function encodeStr(str, noEscapeTable, hexTable) {
  let len = str.length;
  if (len === 0)
    return "";
  let out = "", lastPos = 0, i = 0;
  outer:
    for (;i < len; i++) {
      let c = str.charCodeAt(i);
      while (c < 128) {
        if (noEscapeTable[c] !== 1) {
          if (lastPos < i)
            out += str.slice(lastPos, i);
          lastPos = i + 1, out += hexTable[c];
        }
        if (++i === len)
          break outer;
        c = str.charCodeAt(i);
      }
      if (lastPos < i)
        out += str.slice(lastPos, i);
      if (c < 2048) {
        lastPos = i + 1, out += hexTable[192 | c >> 6] + hexTable[128 | c & 63];
        continue;
      }
      if (c < 55296 || c >= 57344) {
        lastPos = i + 1, out += hexTable[224 | c >> 12] + hexTable[128 | c >> 6 & 63] + hexTable[128 | c & 63];
        continue;
      }
      if (++i, i >= len)
        throw $ERR_INVALID_URI();
      let c2 = str.charCodeAt(i) & 1023;
      lastPos = i + 1, c = 65536 + ((c & 1023) << 10 | c2), out += hexTable[240 | c >> 18] + hexTable[128 | c >> 12 & 63] + hexTable[128 | c >> 6 & 63] + hexTable[128 | c & 63];
    }
  if (lastPos === 0)
    return str;
  if (lastPos < len)
    return out + str.slice(lastPos);
  return out;
}
function isIpv6Hostname(hostname) {
  return hostname.charCodeAt(0) === 91 /* LEFT_SQUARE_BRACKET */ && hostname.charCodeAt($toLength(hostname.length - 1)) === 93 /* RIGHT_SQUARE_BRACKET */;
}
var warnInvalidPort = !0;
function getHostname(self, rest, hostname, url) {
  for (let i = 0;i < hostname.length; ++i) {
    let code = hostname.charCodeAt(i);
    if (!(code !== 47 /* FORWARD_SLASH */ && code !== 92 /* BACKWARD_SLASH */ && code !== 35 /* HASH */ && code !== 63 /* QUESTION_MARK */ && code !== 58 /* COLON */)) {
      if (warnInvalidPort && code === 58 /* COLON */) {
        let detail = `The URL ${url} is invalid. Future versions of Node.js will throw an error.`;
        process.emitWarning(detail, "DeprecationWarning", "DEP0170"), warnInvalidPort = !1;
      }
      return self.hostname = hostname.slice(0, i), `/${hostname.slice(i)}${rest}`;
    }
  }
  return rest;
}
function urlFormat(urlObject, options) {
  if (typeof urlObject === "string")
    urlObject = urlParse(urlObject);
  else if (typeof urlObject !== "object" || urlObject === null)
    throw $ERR_INVALID_ARG_TYPE("urlObject", ["Object", "string"], urlObject);
  else if (urlObject instanceof URL) {
    let fragment = !0, unicode = !1, search = !0, auth = !0;
    if (options) {
      if (validateObject(options, "options"), options.fragment != null)
        fragment = Boolean(options.fragment);
      if (options.unicode != null)
        unicode = Boolean(options.unicode);
      if (options.search != null)
        search = Boolean(options.search);
      if (options.auth != null)
        auth = Boolean(options.auth);
    }
    return formatWhatwgURL(urlObject, fragment, unicode, search, auth);
  }
  if (!(urlObject instanceof Url))
    return Url.prototype.format.call(urlObject);
  return urlObject.format();
}
function formatWhatwgURL(url, fragment, unicode, search, auth) {
  let href = url.href;
  if (fragment && !unicode && search && auth)
    return href;
  let ret = url.protocol;
  if (href.startsWith(ret + "//")) {
    ret += "//";
    let hasUsername = url.username !== "", hasPassword = url.password !== "";
    if (auth && (hasUsername || hasPassword)) {
      if (hasUsername)
        ret += url.username;
      if (hasPassword)
        ret += ":" + url.password;
      ret += "@";
    }
    ret += unicode ? domainToUnicode(url.hostname) || url.hostname : url.hostname;
    let { port } = url;
    if (port !== "")
      ret += ":" + port;
  } else if (url.pathname.startsWith("//"))
    ret += "/.";
  ret += url.pathname;
  let hashAt = href.indexOf("#"), queryEnd = hashAt === -1 ? href.length : hashAt;
  if (search)
    ret += url.search || (href[queryEnd - 1] === "?" ? "?" : "");
  if (fragment)
    ret += url.hash || (hashAt !== -1 ? "#" : "");
  return ret;
}
Url.prototype.format = function format() {
  var auth = this.auth || "";
  if (auth)
    auth = encodeStr(auth, noEscapeAuth, getHexTable()), auth += "@";
  var protocol = this.protocol || "", pathname = this.pathname || "", hash = this.hash || "", host = "", query = "";
  if (protocol && protocol.substr(-1) !== ":")
    protocol += ":";
  let thisHost = this.host, thisHostname;
  if (thisHost)
    host = auth + thisHost;
  else if (thisHostname = this.hostname) {
    host = auth + (thisHostname.includes(":") && !isIpv6Hostname(thisHostname) ? "[" + thisHostname + "]" : thisHostname);
    let thisPort = this.port;
    if (thisPort)
      host += ":" + thisPort;
  }
  let thisQuery = this.query;
  if (thisQuery && typeof thisQuery === "object" && Object.keys(thisQuery).length)
    query = new URLSearchParams(thisQuery).toString();
  var search = this.search || query && "?" + query || "";
  let { slashes } = this;
  if (slashes || slashedProtocol[protocol]) {
    if (slashes || host) {
      if (pathname && pathname.charAt(0) !== "/")
        pathname = "/" + pathname;
      host = "//" + host;
    } else if (protocol.startsWith("file"))
      host = "//";
  }
  if (hash && hash.charAt(0) !== "#")
    hash = "#" + hash;
  if (search && search.charAt(0) !== "?")
    search = "?" + search;
  return pathname = pathname.replace(/[?#]/g, function(match) {
    return encodeURIComponent(match);
  }), search = search.replace(/#/g, "%23"), protocol + host + pathname + search + hash;
};
function urlResolve(source, relative) {
  return urlParse(source, !1, !0).resolve(relative);
}
Url.prototype.resolve = function resolve(relative) {
  return this.resolveObject(urlParse(relative, !1, !0)).format();
};
function urlResolveObject(source, relative) {
  if (!source)
    return relative;
  return urlParse(source, !1, !0).resolveObject(relative);
}
Url.prototype.resolveObject = function resolveObject(relative) {
  if (typeof relative === "string") {
    var rel = new Url;
    rel.parse(relative, !1, !0), relative = rel;
  }
  var result = new Url, tkeys = Object.keys(this);
  for (var tk = 0;tk < tkeys.length; tk++) {
    var tkey = tkeys[tk];
    result[tkey] = this[tkey];
  }
  if (result.hash = relative.hash, relative.href === "")
    return result.href = result.format(), result;
  if (relative.slashes && !relative.protocol) {
    var rkeys = Object.keys(relative);
    for (var rk = 0;rk < rkeys.length; rk++) {
      var rkey = rkeys[rk];
      if (rkey !== "protocol")
        result[rkey] = relative[rkey];
    }
    if (slashedProtocol[result.protocol] && result.hostname && !result.pathname)
      result.pathname = "/", result.path = result.pathname;
    return result.href = result.format(), result;
  }
  let relativeProtocol = relative.protocol;
  if (relativeProtocol && relativeProtocol !== result.protocol) {
    if (!slashedProtocol[relativeProtocol]) {
      var keys = Object.keys(relative);
      for (var v = 0;v < keys.length; v++) {
        var k = keys[v];
        result[k] = relative[k];
      }
      return result.href = result.format(), result;
    }
    if (result.protocol = relativeProtocol, !relative.host && !(relativeProtocol === "file" || relativeProtocol === "file:") && !hostlessProtocol[relativeProtocol]) {
      let relPath = (relative.pathname || "").split("/");
      while (relPath.length && !(relative.host = relPath.shift()))
        ;
      if (relative.host ||= "", relative.hostname ||= "", relPath[0] !== "")
        relPath.unshift("");
      if (relPath.length < 2)
        relPath.unshift("");
      result.pathname = relPath.join("/");
    } else
      result.pathname = relative.pathname;
    result.search = relative.search, result.query = relative.query, result.host = relative.host || "", result.auth = relative.auth, result.hostname = relative.hostname || relative.host, result.port = relative.port;
    let resultPathname = result.pathname, resultSearch;
    if (resultPathname || (resultSearch = result.search))
      result.path = (resultPathname || "") + ((resultSearch ?? result.search) || "");
    return result.slashes = result.slashes || relative.slashes, result.href = result.format(), result;
  }
  let isSourceAbs = result.pathname && result.pathname.charAt(0) === "/", isRelAbs = relative.host || relative.pathname && relative.pathname.charAt(0) === "/", mustEndAbs = isRelAbs || isSourceAbs || result.host && relative.pathname, removeAllDots = mustEndAbs, srcPath = result.pathname && result.pathname.split("/") || [], relPath = relative.pathname && relative.pathname.split("/") || [], psychotic = result.protocol && !slashedProtocol[result.protocol];
  if (psychotic) {
    result.hostname = "", result.port = null;
    let resultHost = result.host;
    if (resultHost)
      if (srcPath[0] === "")
        srcPath[0] = resultHost;
      else
        srcPath.unshift(resultHost);
    if (result.host = "", relative.protocol) {
      relative.hostname = null, relative.port = null, result.auth = null;
      let relativeHost = relative.host;
      if (relativeHost)
        if (relPath[0] === "")
          relPath[0] = relativeHost;
        else
          relPath.unshift(relativeHost);
      relative.host = null;
    }
    mustEndAbs &&= relPath[0] === "" || srcPath[0] === "";
  }
  if (isRelAbs) {
    let relativeHost = relative.host;
    if (relativeHost || relativeHost === "") {
      if (result.host !== relativeHost)
        result.auth = null;
      result.host = relativeHost, result.port = relative.port;
    }
    let relativeHostname = relative.hostname;
    if (relativeHostname || relativeHostname === "") {
      if (result.hostname !== relativeHostname)
        result.auth = null;
      result.hostname = relativeHostname;
    }
    result.search = relative.search, result.query = relative.query, srcPath = relPath;
  } else if (relPath.length)
    srcPath ||= [], srcPath.pop(), srcPath = srcPath.concat(relPath), result.search = relative.search, result.query = relative.query;
  else {
    let relativeSearch = relative.search;
    if (relativeSearch != null && relativeSearch !== void 0) {
      if (psychotic) {
        result.hostname = result.host = srcPath.shift();
        var authInHost = result.host && result.host.indexOf("@") > 0 ? result.host.split("@") : !1;
        if (authInHost)
          result.auth = authInHost.shift(), result.hostname = result.host = authInHost.shift();
      }
      result.search = relativeSearch, result.query = relative.query;
      let { pathname: resultPathname, search: resultSearch } = result;
      if (resultPathname !== null || resultSearch !== null)
        result.path = (resultPathname ? resultPathname : "") + (resultSearch ? resultSearch : "");
      return result.href = result.format(), result;
    }
  }
  if (!srcPath.length) {
    result.pathname = null;
    let resultSearch = result.search;
    if (resultSearch)
      result.path = "/" + resultSearch;
    else
      result.path = null;
    return result.href = result.format(), result;
  }
  var last = srcPath.slice(-1)[0], hasTrailingSlash = (result.host || relative.host || srcPath.length > 1) && (last === "." || last === "..") || last === "", up = 0;
  for (var i = srcPath.length;i >= 0; i--)
    if (last = srcPath[i], last === ".")
      srcPath.splice(i, 1);
    else if (last === "..")
      srcPath.splice(i, 1), up++;
    else if (up)
      srcPath.splice(i, 1), up--;
  if (!mustEndAbs && !removeAllDots)
    for (;up--; up)
      srcPath.unshift("..");
  if (mustEndAbs && srcPath[0] !== "" && (!srcPath[0] || srcPath[0].charAt(0) !== "/"))
    srcPath.unshift("");
  if (hasTrailingSlash && srcPath.join("/").substr(-1) !== "/")
    srcPath.push("");
  var isAbsolute = srcPath[0] === "" || srcPath[0] && srcPath[0].charAt(0) === "/";
  if (psychotic) {
    result.hostname = isAbsolute ? "" : srcPath.length ? srcPath.shift() : "", result.host = result.hostname;
    var authInHost = result.host && result.host.indexOf("@") > 0 ? result.host.split("@") : !1;
    if (authInHost)
      result.auth = authInHost.shift(), result.hostname = result.host = authInHost.shift();
  }
  if (mustEndAbs ||= result.host && srcPath.length, mustEndAbs && !isAbsolute)
    srcPath.unshift("");
  if (srcPath.length > 0)
    result.pathname = srcPath.join("/");
  else
    result.pathname = null, result.path = null;
  let resultPathname = result.pathname, resultSearch;
  if (resultPathname !== null || (resultSearch = result.search) !== null)
    resultSearch ??= result.search, result.path = (resultPathname ? resultPathname : "") + (resultSearch ? resultSearch : "");
  return result.auth = relative.auth || result.auth, result.slashes = result.slashes || relative.slashes, result.href = result.format(), result;
};
Url.prototype.parseHost = function parseHost() {
  var host = this.host, port = portPattern.exec(host);
  if (port) {
    if (port = port[0], port !== ":")
      this.port = port.slice(1);
    host = host.slice(0, host.length - port.length);
  }
  if (host)
    this.hostname = host;
};
var isWindows = !1, encodePathCharsRe = /[\0\t\n\r "#%?[\\\]^|~]/g, encodePathCharsMap = {
  __proto__: null,
  "\x00": "%00",
  "\t": "%09",
  "\n": "%0A",
  "\r": "%0D",
  " ": "%20",
  '"': "%22",
  "#": "%23",
  "%": "%25",
  "?": "%3F",
  "[": "%5B",
  "\\": "%5C",
  "]": "%5D",
  "^": "%5E",
  "|": "%7C",
  "~": "%7E"
};
function encodeWindowsPathChar(ch) {
  return ch === "\\" ? "/" : encodePathCharsMap[ch];
}
function encodePosixPathChar(ch) {
  return encodePathCharsMap[ch];
}
function createFileURL(filepath, windows, hostname) {
  let outURL;
  try {
    outURL = new URL("file://" + filepath.replace(encodePathCharsRe, windows ? encodeWindowsPathChar : encodePosixPathChar));
  } catch {
    throw $ERR_INVALID_URL(filepath);
  }
  if (hostname !== void 0) {
    try {
      new URL("file://" + hostname + "/");
    } catch {
      throw $ERR_INVALID_URL(filepath, hostname);
    }
    outURL.hostname = hostname;
  }
  return outURL;
}
function pathToFileURL(filepath, options) {
  validateString(filepath, "path");
  let path = ((kept_path ??= require.toKeep("path")) ?? require("path")), windows = options?.windows ?? isWindows, isUNC = windows && filepath.startsWith("\\\\"), resolved = isUNC ? filepath : windows ? path.win32.resolve(filepath) : path.posix.resolve(filepath);
  if (isUNC || windows && resolved.startsWith("\\\\")) {
    let prefixLength = resolved.startsWith("\\\\?\\UNC\\") ? 8 : 2, hostnameEndIndex = resolved.indexOf("\\", prefixLength);
    if (hostnameEndIndex === -1)
      throw $ERR_INVALID_ARG_VALUE("path", resolved, "Missing UNC resource path");
    if (hostnameEndIndex === prefixLength)
      throw $ERR_INVALID_ARG_VALUE("path", resolved, "Empty UNC servername");
    let hostname = resolved.slice(prefixLength, hostnameEndIndex);
    return createFileURL(resolved.slice(hostnameEndIndex), !0, hostname);
  }
  let filePathLast = filepath.charCodeAt(filepath.length - 1);
  if ((filePathLast === 47 /* FORWARD_SLASH */ || windows && filePathLast === 92 /* BACKWARD_SLASH */) && resolved[resolved.length - 1] !== path.sep)
    resolved += "/";
  return createFileURL(resolved, windows);
}
function getPathFromURLWin32(url) {
  let { hostname, pathname } = url;
  for (let n = 0;n < pathname.length; n++)
    if (pathname[n] === "%") {
      let third = pathname.codePointAt(n + 2) | 32;
      if (pathname[n + 1] === "2" && third === 102 || pathname[n + 1] === "5" && third === 99)
        throw $ERR_INVALID_FILE_URL_PATH("File URL path must not include encoded \\ or / characters");
    }
  if (pathname = `${pathname}`.replace(/\//g, "\\"), pathname = decodeURIComponent(pathname), hostname !== "")
    return `\\\\${domainToUnicode(hostname)}${pathname}`;
  let letter = pathname.codePointAt(1) | 32, sep = pathname[2];
  if (letter < 97 || letter > 122 || sep !== ":")
    throw $ERR_INVALID_FILE_URL_PATH("File URL path must be absolute");
  return pathname.slice(1);
}
function getPathFromURLPosix(url) {
  if (url.hostname !== "")
    throw $ERR_INVALID_FILE_URL_HOST('File URL host must be "localhost" or empty on linux');
  let pathname = url.pathname;
  for (let n = 0;n < pathname.length; n++)
    if (pathname[n] === "%") {
      let third = pathname.codePointAt(n + 2) | 32;
      if (pathname[n + 1] === "2" && third === 102)
        throw $ERR_INVALID_FILE_URL_PATH("File URL path must not include encoded / characters");
    }
  return `${pathname}`.includes("%") ? decodeURIComponent(pathname) : pathname;
}
function fileURLToPath(url, options) {
  let windows = options?.windows;
  if (windows !== void 0 && windows !== null || typeof url !== "string" && !(url instanceof URL)) {
    let parsed;
    if (typeof url === "string")
      parsed = new URL(url);
    else if (isURL(url))
      parsed = url;
    else
      throw $ERR_INVALID_ARG_TYPE("path", ["string", "URL"], url);
    if (parsed.protocol !== "file:")
      throw $ERR_INVALID_URL_SCHEME("file");
    return windows ?? !1 ? getPathFromURLWin32(parsed) : getPathFromURLPosix(parsed);
  }
  try {
    return Bun.fileURLToPath(url);
  } catch (err) {
    if (err?.code === "ERR_INVALID_FILE_URL_PATH")
      err.input = typeof url === "string" ? new URL(url) : url;
    throw err;
  }
}
function percentDecodeIntoBuffer(pathname) {
  let input = Buffer.from(pathname, "utf8"), length = input.length, output = Buffer.allocUnsafe(length), j = 0;
  for (let i = 0;i < length; ++i) {
    let byte = input[i];
    if (byte !== 37 /* PERCENT */) {
      output[j++] = byte;
      continue;
    }
    let hi = hexByteToNumber(input[i + 1]), lo = hexByteToNumber(input[i + 2]);
    if (hi === -1 || lo === -1) {
      output[j++] = 37 /* PERCENT */;
      continue;
    }
    output[j++] = hi << 4 | lo, i += 2;
  }
  return output.subarray(0, j);
}
function hexByteToNumber(byte) {
  if (byte >= 48 && byte <= 57)
    return byte - 48;
  if (byte >= 65 && byte <= 70)
    return byte - 65 + 10;
  if (byte >= 97 && byte <= 102)
    return byte - 97 + 10;
  return -1;
}
function fileURLToPathBuffer(path, options) {
  let windows = options?.windows;
  if (typeof path === "string")
    path = new URL(path);
  else if (!isURL(path))
    throw $ERR_INVALID_ARG_TYPE("path", ["string", "URL"], path);
  let url = path;
  if (url.protocol !== "file:")
    throw $ERR_INVALID_URL_SCHEME("file");
  if (windows ?? !1) {
    let pathname = url.pathname.replaceAll("/", "\\"), decoded = percentDecodeIntoBuffer(pathname), hostname = url.hostname;
    if (hostname !== "")
      return Buffer.concat([Buffer.from("\\\\", "ascii"), Buffer.from(domainToUnicode(hostname), "utf8"), decoded]);
    let letter = decoded[1] | 32, sep = decoded[2];
    if (letter < 97 || letter > 122 || sep !== 58 /* COLON */)
      throw $ERR_INVALID_FILE_URL_PATH("File URL path must be absolute");
    return decoded.subarray(1);
  }
  if (url.hostname !== "")
    throw $ERR_INVALID_FILE_URL_HOST('File URL host must be "localhost" or empty on linux');
  return percentDecodeIntoBuffer(url.pathname);
}
var all = binding.newDeferring(Object.prototype, {
  parse: urlParse,
  resolve: urlResolve,
  resolveObject: urlResolveObject,
  format: urlFormat,
  Url,
  URLSearchParams,
  URL
});
binding.defer(all, "URLPattern", () => binding.hasTranslated ? URLPattern : void 0);
Object.assign(all, {
  pathToFileURL,
  fileURLToPath,
  fileURLToPathBuffer,
  urlToHttpOptions,
  domainToASCII,
  domainToUnicode
});
var in_default = all;
module.exports = in_default;

// From src/js/node/url.ts:
/*
 * Copyright Joyent, Inc. and other Node contributors.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a
 * copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the
 * following conditions:
 *
 * The above copyright notice and this permission notice shall be included
 * in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
 * OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
 * NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
 * DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
 * USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
