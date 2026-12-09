"use dough";
import * as raw from "node:io/queries";
import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { createSocket } from "./dgram.ts";
import { connect } from "./net-sockets.ts";

const errors = require("internal/errors");
const TYPES = { A: 1, AAAA: 28, ANY: 255, CAA: 257, CNAME: 5, MX: 15, NAPTR: 35, NS: 2, PTR: 12, SOA: 6, SRV: 33, TLSA: 52, TXT: 16 };
const CODES = { 1: "ENODATA", 2: "EFORMERR", 3: "ESERVFAIL", 4: "ENOTFOUND", 5: "ENOTIMP", 6: "EREFUSED", 8: "EBADNAME", 10: "EBADRESP", 11: "ECONNREFUSED", 12: "ETIMEOUT", 24: "ECANCELLED", 26: "ENOSERVER" };
const [NO_DATA, NOT_FOUND, BAD_NAME, BAD_RESPONSE, UNREACHED, TIMEOUT, CANCELLED, NO_SERVER] = [1, 4, 8, 10, 11, 12, 24, 26], AGAIN = [3, 5, 6, BAD_RESPONSE, UNREACHED, TIMEOUT];
const utf8 = text => Buffer.from(text, "latin1").toString(), kAsk = Symbol("ask"), kReverse = Symbol("reverse");

function failure(code, syscall, hostname, errno) {
  return Object.assign(new Error(`${syscall} ${code}${hostname ? " " + hostname : ""}`), { errno, code, syscall }, hostname && { hostname });
}

function shaped(type, [, ttl, n, t], isAny) {
  if (type === "A" || type === "AAAA") return { address: t[0], ttl, type };
  if (type === "MX") return { exchange: t[0], priority: n[0], type };
  if (type === "SRV") return { name: t[0], port: n[2], priority: n[0], weight: n[1], type };
  if (type === "CAA") return { critical: n[0], type, ...((!isAny || t[0] !== "type") && { [utf8(t[0])]: t[1] }) };
  if (type === "NAPTR") return { flags: utf8(t[0]), service: utf8(t[1]), regexp: utf8(t[2]), replacement: t[3], order: n[0], preference: n[1], type: isAny ? type : undefined };
  if (type === "SOA") return { nsname: t[0], hostmaster: t[1], serial: n[0], refresh: n[1], retry: n[2], expire: n[3], minttl: n[4], type: isAny ? type : undefined };
  if (type === "TLSA") return { certUsage: n[0], selector: n[1], match: n[2], data: new Uint8Array(Buffer.from(t[0], "latin1")).buffer, ...(isAny && { type }) };
  return type === "TXT" ? (isAny ? { entries: t, type } : t) : isAny ? { value: t[0], type } : t[0];
}

/** The number of a failure, or what the program gets */
function records(asked, entries, withTtl) {
  if (typeof entries === "number") return entries;
  if (asked === "A" || asked === "AAAA") return entries.map(e => (withTtl ? { address: e[3][0], ttl: e[1] } : e[3][0]));
  const of = type => entries.filter(e => e[0] === TYPES[type]).slice(0, type === "SOA" ? 1 : undefined).map(e => shaped(type, e, asked === "ANY"));
  if (asked === "ANY") return "CNAME A AAAA MX NS TXT SRV PTR NAPTR SOA TLSA CAA".split(" ").flatMap(of);
  const found = of(asked);
  if (found.length === 0 && ["NS", "PTR", "CNAME", "SOA"].includes(asked)) return asked === "SOA" ? BAD_RESPONSE : NO_DATA;
  return asked === "SOA" ? found[0] : found;
}

/** It returns what gives up. */
function exchange([host, port], question, patience, tell) {
  const id = crypto.getRandomValues(new Uint16Array(1))[0], bytes = raw.query(id, question), socket = createSocket(isIP(host) === 6 ? "udp6" : "udp4");
  let stream, isOver = false;
  const over = answer => {
    if (isOver) return;
    isOver = true;
    clearTimeout(timer);
    socket.close();
    stream?.destroy();
    tell(answer);
  };
  const whole = () => {
    let all = Buffer.alloc(0);
    stream = connect({ host, port }).on("error", () => over(UNREACHED)).on("end", () => over(BAD_RESPONSE));
    stream.on("data", part => {
      all = Buffer.concat([all, part]);
      if (all.length < 2 || all.length < 2 + all.readUInt16BE(0)) return;
      const answer = raw.read(all.subarray(2, 2 + all.readUInt16BE(0)), question);
      over(answer < 0 ? BAD_RESPONSE : answer);
    });
    stream.write(bytes);
  };
  const timer = setTimeout(over, patience, TIMEOUT);
  socket.on("error", () => over(UNREACHED)).on("message", reply => {
    const answer = reply.length >= 2 && reply.readUInt16BE(0) === id ? raw.read(reply, question) : -1;
    if (answer === -2) stream ?? whole();
    else if (answer !== -1) over(answer);
  });
  socket.connect(port, host, () => isOver || socket.send(bytes.subarray(2)));
  return over;
}

function serverIn(text, i) {
  errors.expectString(text, `servers[${i}]`);
  const [, six, four, port = 53] = (!isIP(text) && /^(?:\[(.+)\]|([^:]+))(?::(\d+))?$/.exec(text)) || [], host = isIP(text) ? text : isIP(six ?? "") === 6 ? six : isIP(four ?? "") === 4 ? four : undefined;
  if (host === undefined) throw $$coded("TypeError", "ERR_INVALID_IP_ADDRESS", "Invalid IP address: " + text);
  return [host, +port];
}

function backwards(address) {
  if (isIP(address) === 4) return address.split(".").reverse().join(".") + ".in-addr.arpa";
  const [head, tail] = new URL(`http://[${address}]`).hostname.slice(1, -1).split("::").map(it => (it === "" ? [] : it.split(":")));
  return [...[...head, ...Array(8 - head.length - (tail?.length ?? 0)).fill("0"), ...(tail ?? [])].map(it => it.padStart(4, "0")).join("")].reverse().join(".") + ".ip6.arpa";
}

class Asker {
  #servers;
  #timeout;
  #tries;
  #open = new Set();

  constructor(options) {
    const { timeout = -1, tries = 4, maxTimeout = 0 } = options ?? {};
    errors.expectInteger(timeout, "options.timeout", -1, 2147483647);
    errors.expectInteger(tries, "options.tries", 1, 2147483647);
    errors.expectInteger(maxTimeout, "options.maxTimeout", 0, 4294967295);
    [this.#timeout, this.#tries] = [turn => Math.min((timeout > 0 ? timeout : 2000) * 2 ** turn, maxTimeout || Infinity), tries];
  }

  get #known() {
    return (this.#servers ??= raw.servers().flatMap((it, i, all) => (i % 2 === 0 ? [[it, all[i + 1]]] : [])));
  }

  #send(name, type, tell) {
    const ascii = /[^\0-\x7f]/.test(name) ? domainToASCII(name) : name.toLowerCase(), question = ascii || !name ? raw.question(ascii, TYPES[type]) : null, servers = this.#known;
    if (question === null || servers.length === 0 || /\.onion\.?$/.test(ascii)) return void process.nextTick(tell, question === null ? BAD_NAME : servers.length === 0 ? NO_SERVER : NOT_FOUND);
    const attempt = turn => {
      const giveUp = exchange(servers[turn % servers.length], question, this.#timeout(Math.trunc(turn / servers.length)), answer => {
        this.#open.delete(giveUp);
        if (AGAIN.includes(answer) && turn + 1 < this.#tries * servers.length) attempt(turn + 1);
        else setImmediate(tell, answer);
      });
      this.#open.add(giveUp);
    };
    attempt(0);
  }

  [kAsk](name, type, options, done) {
    this.#send(name, type, answer => {
      const found = records(type, answer, !!options?.ttl);
      if (typeof found === "number") done(failure(CODES[found], "query" + type[0] + type.slice(1).toLowerCase(), name));
      else done(null, found);
    });
  }

  [kReverse](address, done) {
    if (!isIP(address)) throw failure("EINVAL", "getHostByAddr", address, -22);
    const known = raw.namesOf(address);
    if (known.length > 0) return void process.nextTick(done, null, known);
    this.#send(backwards(address), "PTR", answer => {
      const found = records("PTR", answer);
      if (typeof found === "number") done(failure(CODES[found === CANCELLED ? found : NOT_FOUND], "getHostByAddr", address));
      else done(null, found);
    });
  }

  cancel() {
    for (const giveUp of [...this.#open]) giveUp(CANCELLED);
  }

  getServers() {
    return this.#known.map(([host, port]) => (port === 53 ? host : `${host.includes(":") ? `[${host}]` : host}:${port}`));
  }

  setServers(servers) {
    errors.expectArray(servers, "servers");
    const all = servers.map(serverIn);
    if (this.#open.size > 0) throw $$coded("Error", "ERR_DNS_SET_SERVERS_FAILED", `c-ares failed to set servers: "There are pending queries." [${$$inspected(servers)}]`);
    this.#servers = all;
  }

  setLocalAddress() {
    $$lacking();
  }
}

function typeCalled(type) {
  errors.expectString(type, "rrtype");
  if (!Object.hasOwn(TYPES, type)) throw errors.ERR_INVALID_ARG_VALUE("rrtype", type);
  return type;
}

function calling(asker, name, type, options, done) {
  if (typeof options === "function") [options, done] = [undefined, options];
  errors.expectString(name, "name");
  errors.expectFunction(done, "callback");
  if (type === "") asker[kReverse](name, done);
  else asker[kAsk](name, type, options, done);
  return {};
}

function promising(asker, name, type, options) {
  errors.expectString(name, "name");
  return new Promise((resolve, reject) => void calling(asker, name, type, options, (e, found) => (e ? reject(e) : resolve(found))));
}

function methods(ask, askerOf) {
  const of = type =>
    function (name, options, done) {
      return ask(askerOf(this), name, type, options, done);
    };
  return {
    resolve(name, type, done) {
      return typeof type === "function" ? ask(askerOf(this), name, "A", type) : ask(askerOf(this), name, typeCalled(type ?? "A"), done);
    },
    resolve4: of("A"),
    resolve6: of("AAAA"),
    resolveAny: of("ANY"),
    resolveCaa: of("CAA"),
    resolveCname: of("CNAME"),
    resolveMx: of("MX"),
    resolveNaptr: of("NAPTR"),
    resolveNs: of("NS"),
    resolvePtr: of("PTR"),
    resolveSoa: of("SOA"),
    resolveSrv: of("SRV"),
    resolveTlsa: of("TLSA"),
    resolveTxt: of("TXT"),
    reverse: of(""),
  };
}

export class Resolver extends Asker {}
Object.assign(Resolver.prototype, methods(calling, it => it));

let usual = new Asker();

export function getServers() {
  return usual.getServers();
}

export function setServers(servers) {
  const next = new Asker();
  next.setServers(servers);
  usual = next;
}

function serviceAt(address, port) {
  if (!isIP(address)) throw errors.ERR_INVALID_ARG_VALUE("address", address);
  if (port !== port >>> 0 || port > 65535) throw $$coded("RangeError", "ERR_SOCKET_BAD_PORT", `Port should be >= 0 and < 65536. Received ${$$inspected(port)}`);
  const [hostname] = raw.namesOf(address);
  $$check(hostname !== undefined);
  return $$offThread(() => ({ hostname, service: raw.serviceCalled(port) || `${port}` }));
}

export function lookupService(address, port, done) {
  errors.expectFunction(done, "callback");
  serviceAt(address, port).then(({ hostname, service }) => process.nextTick(done, null, hostname, service));
}

export const { resolve, resolve4, resolve6, resolveAny, resolveCaa, resolveCname, resolveMx, resolveNaptr, resolveNs, resolvePtr, resolveSoa, resolveSrv, resolveTlsa, resolveTxt, reverse } = methods(calling, () => usual);
export const later = { ...methods(promising, () => usual), getServers, setServers, lookupService: serviceAt, Resolver: class Resolver extends Asker {} };
Object.assign(later.Resolver.prototype, methods(promising, it => it));
