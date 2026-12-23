// Which WebSockets are static, and how one is opened, as options.rs, request.rs and WebSocketUpgradeClient.rs of src/runtime/webcore/websocket.

const { Fields, nameOf, trimmed, fieldsFrom, pairsOf } = require("./headers");
// prettier-ignore
const { authorizationOf, linesOf, missingLines, connectRequest, cannotStartHead, parseHead, isExempt, parseURL } = require("./heads");
const { isWatched, tlsFrom, noProxyList } = require("./fetch");
const crypto = require("node:crypto");

const HANDSHAKE_TIME = 120e3;
const CHANNELS = "websocket:open websocket:close websocket:socket_error websocket:ping websocket:pong";
const OFFER = "permessage-deflate; client_max_window_bits";

const textsOf = x => ($isObject(x) ? Array.from($itemsForCaller(x), item => `${item}`) : [`${x}`]);
/** They may not be valid. */
function pairsFrom(headers) {
  if (!$isObject(headers)) return headers;
  if (headers[Symbol.toStringTag] === "Headers") return pairsOf(fieldsFrom(headers), true);
  const list = require("./records").flatPairs(headers, $iteratorForCaller(headers), x => `${x}`);
  return list.flatMap((name, n) => (n & 1 ? [] : [name === undefined ? [] : [name, list[n + 1]]]));
}
/** The engine takes the result too, so that nothing is read twice. */
function optionsFrom(given) {
  if (given === undefined) return { __proto__: null };
  if (!$isObject(given) || given[Symbol.iterator] != null) return { __proto__: null, protocols: textsOf(given) };
  const [options, out] = [$optionsIn(given), { __proto__: null }];
  out.headers = pairsFrom(options.headers);
  const protocols = options.protocols ?? options.protocol;
  if (protocols != null)
    out.protocols = $isObject(protocols) && !(Symbol.iterator in protocols) ? protocols : textsOf(protocols);
  out.tls = options.tls;
  // Even undefined turns it off.
  const compresses = options.perMessageDeflate;
  out.perMessageDeflate = compresses === undefined ? !hasOption(given, "perMessageDeflate") : !!compresses;
  const { proxy } = options;
  if (!$isObject(proxy) || proxy instanceof URL) out.proxy = proxy;
  else {
    const { url, headers, tls } = $optionsIn(proxy);
    out.proxy = { __proto__: null, url: `${url ?? ""}`, headers: pairsFrom(headers), tls };
  }
  return out;
}
function hasOption(o, key) {
  for (; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) if (Object.hasOwn(o, key)) return true;
  return false;
}
const portOf = (url, isSecure) => (url.port ? +url.port : isSecure ? 443 : 80);
/** False if they are not valid. */
function fieldsOfPairs(pairs) {
  try {
    return pairs == null ? new Fields() : Array.isArray(pairs) && fieldsFrom(pairs);
  } catch {
    return false;
  }
}
function settingsOf(tls) {
  const settings = tlsFrom($isObject(tls) ? tls : undefined);
  const [check, context] = [settings?.checkServerIdentity, $sys.context()];
  function checkServerIdentity(name, certificate) {
    try {
      return ($sys.setContext(context), check(name, certificate));
    } catch (error) {
      return ($prelude.report(error), true);
    }
  }
  return check ? { ...settings, checkServerIdentity } : settings;
}

/** Undefined if there is none, and false if the engine has to use it or to refuse it. */
function proxyFrom(given, usualTLS) {
  const {
    url: text,
    headers,
    tls,
  } = typeof given === "string" || given instanceof URL ? { __proto__: null, url: `${given}` } : (given ?? {});
  const fields = fieldsOfPairs(headers);
  if (!fields || (tls && tls !== true && !($isObject(tls) && settingsOf(tls)))) return false;
  if (!text) return;
  const url = parseURL(text);
  const isSecure = url?.protocol === "https:";
  if (!isSecure && url?.protocol !== "http:") return false;
  const settings = isSecure ? settingsOf(tls || usualTLS) : null;
  if (settings && !tls) [settings.servername, settings.checkServerIdentity] = [""];
  return settings !== undefined && { url, port: portOf(url, isSecure), fields, tls: settings };
}
/** Undefined for what the engine has to do or to refuse. */
function planOf(address, options) {
  const url = parseURL(address);
  if (!url || url.href.includes("#") || isWatched(CHANNELS) || $isInModuleGraph()) return;
  if ($optional("./name-statistics")?.counts(url.hostname)) return;
  if (process.env.BUN_CONFIG_WS_HANDSHAKE_TIMEOUT || process.env.BUN_CONFIG_WS_CLOSE_TIMEOUT) return;
  if (/^https?:$/.test(url.protocol)) url.href = url.href.replace("http", "ws");
  const [isKnown, isSecure, isLocal] = /^ws(s)?(\+unix)?:$/.exec(url.protocol) ?? [];
  if (!isKnown || (isSecure && ($sys.isWithout("wss") || $prelude.engineLeads()))) return;

  const [{ protocols = [] }, fields] = [options, fieldsOfPairs(options.headers)];
  if (!fields || !Array.isArray(protocols) || !protocols.every(nameOf)) return;
  if (new Set(protocols.map(text => text.toLowerCase())).size < protocols.length) return;
  const tls = isSecure || $isObject(options.tls) ? settingsOf(options.tls) : null;
  const proxy = proxyFrom(options.proxy, options.tls);
  if (tls === undefined || proxy === false) return;

  const [, path, inner = ""] = isLocal ? /^([^:]*)(?::(.*))?/.exec(url.pathname) : ["", undefined, url.pathname];
  // Bun reaches a longer one through its directory.
  if (path === "" || path?.length > 100) return;
  const port = portOf(url, isSecure);
  return {
    url,
    host: url.hostname || "localhost",
    port,
    path,
    resource: (inner[0] === "/" ? inner : `/${inner}`) + (url.search || (url.href.endsWith("?") ? "?" : "")),
    tls: isSecure ? tls : undefined,
    fields,
    protocols: fields.get("sec-websocket-protocol") ?? protocols.join(", "),
    compresses: options.perMessageDeflate ?? true,
    offer: OFFER,
    proxy: proxy && !isLocal && !isExempt(noProxyList(), url, port) ? proxy : undefined,
  };
}

function requestOf({ url, host, port, tls, resource, fields, protocols, compresses, offer }, key) {
  const authority = fields.get("host") ?? (port === (tls ? 443 : 80) ? host : `${host}:${port}`);
  let text = `GET ${resource} HTTP/1.1\r\nHost: ${authority}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n`;
  if (compresses) text += `Sec-WebSocket-Extensions: ${offer}\r\n`;
  text += `Sec-WebSocket-Key: ${key}\r\n`;
  if (protocols) text += `Sec-WebSocket-Protocol: ${protocols}\r\n`;
  text += missingLines(fields, { Authorization: authorizationOf(url) });
  const list = fields.forRequest();
  for (let n = 0; n < list.length; n += 2)
    if (!/^(host|connection|upgrade|sec-websocket-(version|extensions|key|protocol))$/i.test(list[n]))
      text += `${list[n]}: ${list[n + 1]}\r\n`;
  return Buffer.from(`${text}\r\n`, "latin1");
}
const tokensIn = text => text.split(",").map(trimmed).filter(Boolean);
/** What is wrong with the answer if anything, the protocol, and the Compression. */
function verdictOn(lines, key, { protocols, compresses }) {
  const offered = tokensIn(protocols);
  let upgrade, accept, protocol, compression, upgrades;
  for (let n = 0; n < lines.length; n += 2) {
    const value = lines[n + 1];
    switch (lines[n].toLowerCase()) {
      case "connection":
        upgrades ||= tokensIn(value.toLowerCase()).includes("upgrade");
        break;
      case "upgrade":
        upgrade ??= value;
        break;
      case "sec-websocket-accept":
        accept ??= value;
        break;
      case "sec-websocket-version":
        if (value !== "13") return ["Invalid websocket version", protocol];
        break;
      case "sec-websocket-protocol": {
        const tokens = tokensIn(value);
        if (protocol || tokens.length !== 1 || !offered.includes(tokens[0]))
          return ["Mismatch client protocol", protocol];
        [protocol] = tokens;
        break;
      }
      case "sec-websocket-extensions":
        if (!compresses || compression || !(compression = require("./websocket").Compression.agreedIn(value)))
          return ["Unsupported websocket extension", protocol];
    }
  }
  const expected = $sys
    .digestOf($sys.digestNamed("sha1"), `${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .toString("base64");
  const problems = [
    [!upgrade, "Missing upgrade header"],
    [upgrades === undefined, "Missing connection header"],
    [!accept, "Missing websocket accept header"],
    [!protocol && offered.length, "Missing client protocol"],
    [!upgrades, "Invalid connection header"],
    [upgrade?.toLowerCase() !== "websocket", "Invalid upgrade header"],
    [accept !== expected, "Mismatch websocket accept header"],
  ];
  return [problems.find(([isThere]) => isThere)?.[1], protocol, compression];
}

/**
 * The handlers of a connection until it is a WebSocket. The owner closes the connection to give up. It has
 * "fail(text, code, detail)", "respond(head, rest)", which returns whether to go on, "setProtocol(text)" and "open(compression, rest)".
 * In the place of the last three it may have "takeOver()", which replaces these handlers once the request has been sent.
 */
class Handshake {
  #plan;
  #owner;
  #key;
  #isWithProxy;
  #text = "";
  /** Of the interim responses so far. */
  #skipped = 0;
  constructor(plan, owner) {
    const { host, port, path, tls, proxy, fields } = plan;
    const key = fields.get("sec-websocket-key") ?? "";
    this.#key = /^[A-Za-z\d+/]{21}[AQgw]==$/.test(key) ? key : crypto.randomBytes(16).toString("base64");
    [this.#plan, this.#owner, this.#isWithProxy] = [plan, owner, !!proxy];
    const peer = proxy ? { host: proxy.url.hostname, port: proxy.port, tls: proxy.tls } : { host, port, path, tls };
    this.connection = require("./sockets").connect({ ...peer, sendsProbes: false, namesRefusals: false }, this);
    this.timer = $prelude.setTimeout(() => owner.fail("Timeout"), HANDSHAKE_TIME);
  }
  open() {
    const { host, port, proxy } = this.#plan;
    if (!this.#isWithProxy) {
      this.connection.write(requestOf(this.#plan, this.#key));
      if (require("./channels").has(this.#owner, "takeOver")) this.#owner.takeOver();
      return;
    }
    const lines =
      missingLines(proxy.fields, { "Proxy-Authorization": authorizationOf(proxy.url) }) + linesOf(proxy.fields);
    this.connection.write(connectRequest(`${host}:${port}`, proxy.fields, lines));
  }
  data(bytes) {
    for (let rest = bytes; rest?.length;)
      rest = this.connection.handlers === this ? this.#read(rest) : this.connection.handlers.data(rest);
  }
  /** Returns what is left to read, if it goes on. */
  #read(bytes) {
    const [owner, before] = [this.#owner, this.#text.length];
    const text = (this.#text += bytes.toString("latin1", 0, 4096));
    const from = Math.max(before - 2, 0);
    const end = /\n\r?\n/.exec(text.slice(from));
    const size = end ? from + end.index + end[0].length : text.length;
    const head = end && parseHead(text.slice(0, from + end.index + 1));
    if (end ? !head : !"HTTP/1.".startsWith(text.slice(0, 7)) || cannotStartHead(text))
      return owner.fail("Invalid response", "HPE_INVALID_CONSTANT");
    const isInterim = end && head.status < 200 && head.status !== 101;
    const counted = isInterim ? (this.#skipped += size) : size;
    if (counted > 1024 && counted > 1024 + require("./http").defaultHeaderSize())
      return owner.fail("Response headers too large");
    const rest = bytes.subarray(size - before);
    if (end) this.#text = "";
    if (!end || isInterim) return rest;
    return this.#isWithProxy ? this.#enterTunnel(head, rest) : this.#finish(head, rest);
  }
  #enterTunnel({ status, statusText }, rest) {
    const { tls, host } = this.#plan;
    if (status < 200 || status > 299) {
      const text = status === 407 ? "Proxy authentication required" : "Proxy connection failed";
      return this.#owner.fail(text, "", statusText ? `${status} ${statusText}` : status);
    }
    [this.#isWithProxy, this.#skipped] = [false, 0];
    if (!tls) return (this.open(), rest);
    this.connection.startTLS({ ...tls, servername: tls.servername || host });
    if (rest.length && require("./channels").has(this.connection.channel, "onData"))
      this.connection.channel.onData(rest);
  }
  #finish(head, rest) {
    const owner = this.#owner;
    if (!owner.respond(head, rest)) return;
    if (head.status !== 101) return owner.fail("Expected 101 status code", "", head.status);
    const [problem, protocol = "", compression] = verdictOn(head.lines, this.#key, this.#plan);
    owner.setProtocol(protocol);
    problem ? owner.fail(problem) : owner.open(compression, rest);
  }
  close(error) {
    const owner = this.#owner;
    if (!error) return owner.fail("Connection ended", "ECONNRESET");
    const { stage, code } = error;
    if (stage === "transfer") return owner.fail("Connection ended", code, `read ${code}`);
    if (stage !== "tls") return owner.fail("Failed to connect", stage === "lookup" ? "ENOTFOUND" : code);
    const reason =
      code === "ERR_TLS_CERT_ALTNAME_INVALID"
        ? "Hostname/IP does not match certificate's altnames"
        : error.syscall
          ? "Client network socket disconnected before secure TLS connection was established"
          : error.message;
    owner.fail("TLS handshake failed", code, reason);
  }
}

module.exports = { optionsFrom, planOf, Handshake };
