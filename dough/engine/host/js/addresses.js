"use strict";
const { guardMembers } = require("internal/declared");
const errors = require("internal/errors");
const { canonicalAddress, isInRanges } = binding.net();
const badAddress = () => Object.assign(new Error("Invalid socket address"), { code: "ERR_INVALID_ADDRESS" });
const badPort = errors.maker("ERR_SOCKET_BAD_PORT", RangeError, v => `The "options.port" argument must be a valid IP port number. Got ${errors.describe(v)}.`);
const MAPPED = 0xffff00000000n;

function isSix(family) {
  if (family === 2 || family === 10) return family === 10;
  if (typeof family === "string" && /^ipv[46]$/i.test(family)) return family.endsWith("6");
  const expected = typeof family === "string" ? "'ipv4' or 'ipv6'" : typeof family === "number" && family === family >>> 0 ? "AF_INET or AF_INET6" : "a string or number";
  throw errors.withCode("ERR_INVALID_ARG_VALUE", `The property "options.family" is invalid. Expected ${expected}, received ${errors.describe(family)}`);
}

/** Those of version 4 are where version 6 has them. */
function numberOf(text) {
  if (!text.includes(":")) return MAPPED | text.split(".").reduce((n, part) => (n << 8n) | BigInt(part), 0n);
  const plain = text.replace(/[\d.]+\.\d+$/, four => (numberOf(four) & 0xffffffffn).toString(16).padStart(8, "0").replace(/^.{4}/, "$&:"));
  const [before, after] = plain.split("::").map(side => (side ? side.split(":") : []));
  return [...before, ...Array(8 - before.length - (after?.length ?? 0)).fill("0"), ...(after ?? [])].reduce((n, part) => (n << 16n) | BigInt("0x" + part), 0n);
}

let factsOf, isAddress, isIn, portOf;

function optionOr(options, name, otherwise) {
  const v = binding.option(options, name);
  return v === undefined ? otherwise : v;
}

class SocketAddress {
  #address;
  #canonical;
  #isSix = false;
  #port = 0;
  #flowlabel = 0;

  static {
    isAddress = v => Object(v) === v && #address in v;
    factsOf = v => (isAddress(v) ? { text: v.#canonical, number: numberOf(v.#canonical), isSix: v.#isSix } : undefined);
    portOf = v => v.#port;
    isIn = (ranges, v) => isInRanges(ranges, v.#canonical, v.#isSix ? "ipv6" : "ipv4");
  }

  [binding.cloneAs]() {}

  constructor(options = { __proto__: null }) {
    if (Object(options) !== options) throw errors.ERR_INVALID_ARG_TYPE("options", "of type object", options);
    const address = binding.option(options, "address");
    if (address !== undefined && typeof address !== "string") throw errors.ERR_INVALID_ARG_TYPE('"options.address" argument', "of type string", address);
    const family = optionOr(options, "family", 2);
    this.#isSix = isSix(family);
    const port = optionOr(options, "port", 0);
    if (!Number.isFinite(port) || port <= -1 || port >= 65536) throw badPort(port);
    const flowlabel = optionOr(options, "flowlabel", 0);
    if (typeof flowlabel !== "number") throw errors.ERR_INVALID_ARG_TYPE('"options.flowlabel" argument', "of type number", flowlabel);
    if (flowlabel !== flowlabel >>> 0) throw errors.ERR_OUT_OF_RANGE("options.flowlabel", ">= 0 and <= 4294967295", `${flowlabel}`);
    const given = address ?? (this.#isSix ? "::" : "127.0.0.1");
    const bare = given.replace(this.#isSix ? /[%\0].*/s : /\0.*/s, "");
    this.#canonical = canonicalAddress(bare);
    if (this.#canonical === undefined || bare.includes(":") !== this.#isSix) throw badAddress();
    this.#address = bare === given ? given : this.#canonical;
    this.#port = port | 0;
    this.#flowlabel = this.#isSix ? flowlabel : 0;
  }

  static isSocketAddress(value) {
    return factsOf(value) !== undefined && Object.getPrototypeOf(value) === SocketAddress.prototype;
  }

  static parse(input) {
    if (typeof input !== "string" && !(input instanceof String)) throw errors.ERR_INVALID_ARG_TYPE("input", "of type string", input);
    const url = URL.parse(`http://${input}`);
    const address = url && canonicalAddress(url.hostname.replace(/^\[|\]$/g, ""));
    return address ? new SocketAddress({ address, port: +url.port, family: address.includes(":") ? 10 : 2 }) : undefined;
  }

  get address() {
    return this.#address;
  }

  get addrfamily() {
    return this.#isSix ? 10 : 2;
  }

  get family() {
    return this.#isSix ? "ipv6" : "ipv4";
  }

  get flowlabel() {
    return this.#flowlabel;
  }

  get port() {
    return this.#port;
  }

  toJSON() {
    return { address: this.address, family: this.family, port: this.port, flowlabel: this.flowlabel };
  }
}
guardMembers(SocketAddress, isAddress, {});
errors.arrange(SocketAddress.prototype, ["constructor"]);
Object.defineProperty(SocketAddress.prototype, "addrfamily", { __proto__: null, configurable: false });
Object.defineProperty(SocketAddress.prototype, Symbol.toStringTag, { __proto__: null, value: "SocketAddress", configurable: true });

function expectType(v, name, type = "string") {
  if (typeof v === type) return;
  const e = errors.ERR_INVALID_ARG_TYPE(name, "of type " + type, v);
  e.message = `The "${name}" property must be of type ${type}, got ${Array.isArray(v) ? "array" : typeof v}`;
  throw e;
}

function addressFrom(v, name, family = "ipv4") {
  if (factsOf(v)) return factsOf(v);
  expectType(v, name);
  expectType(family, "family");
  return factsOf(new SocketAddress({ address: v, family }));
}

const version = a => (a.isSix ? "IPv6" : "IPv4");
const isComparable = (a, b) => a.number >> 32n === 0xffffn ? b.number >> 32n === 0xffffn || (a.isSix && b.isSix) : a.isSix && b.isSix;

function ruleFor(text) {
  const [, kind, first, last] = /^(\w+): \w+ ([^-/]*).?(.*)$/.exec(text);
  const from = written => addressFrom(written, "address", written.includes(":") ? "ipv6" : "ipv4");
  const a = from(first);
  const z = kind === "Range" ? from(last) : a;
  const free = kind === "Subnet" ? (1n << BigInt((a.isSix ? 128 : 32) - last)) - 1n : 0n;
  const [low, high] = [a.number & ~free, z.number | free];
  return { text, range: [low >> 64n, low, high >> 64n, high, BigInt((kind === "Range") + 2 * a.isSix + 4 * z.isSix)] };
}

/** The rules of a list and its clones, a line for each. It begins with how far it goes, and with a lock. */
class Log {
  read = 8;

  constructor(memory = new SharedArrayBuffer(8, { maxByteLength: 1 << 26 })) {
    this.memory = memory;
    this.head = new Int32Array(memory, 0, 2);
    Atomics.compareExchange(this.head, 0, 0, 8);
  }

  add(line) {
    while (Atomics.compareExchange(this.head, 1, 0, 1) !== 0);
    try {
      const end = this.head[0] + line.length + 1;
      if (end > this.memory.byteLength) this.memory.grow(Math.min(end * 2, this.memory.maxByteLength));
      Buffer.from(this.memory, this.head[0], line.length + 1).latin1Write(line + "\n");
      Atomics.store(this.head, 0, end);
    } finally {
      Atomics.store(this.head, 1, 0);
    }
  }

  news() {
    const from = this.read;
    this.read = Atomics.load(this.head, 0);
    return from === this.read ? [] : Buffer.from(this.memory, from, this.read - from - 1).latin1Slice().split("\n");
  }
}

class BlockList {
  #known = [];
  #ranges = new BigUint64Array(0);
  #log;

  static isBlockList(value) {
    return Object(value) === value && #known in value;
  }

  static {
    exports.revive = memory => {
      if (memory === undefined) return {};
      const made = new BlockList();
      made.#log = new Log(memory);
      return made;
    };
  }

  get #rules() {
    for (const text of this.#log?.news() ?? []) this.#known.unshift(ruleFor(text));
    return this.#known;
  }

  #add(text) {
    if (this.#log) this.#log.add(text);
    else this.#known.unshift(ruleFor(text));
  }

  [binding.privateName("carryAs")](isKept) {
    if (isKept) return ["addresses"];
    if (this.#log === undefined) {
      this.#log = new Log();
      for (const rule of this.#known.splice(0).reverse()) this.#log.add(rule.text);
    }
    return ["addresses", this.#log.memory];
  }

  [binding.cloneAs]() {
    return exports.revive(this[binding.privateName("carryAs")]()[1]);
  }

  addAddress(address, family = undefined) {
    const a = addressFrom(address, "address", family);
    this.#add(`Address: ${version(a)} ${a.text}`);
  }

  addRange(start, end, family = undefined) {
    const a = addressFrom(start, "start", family);
    const z = addressFrom(end, "end", family);
    if (isComparable(a, z) && a.number > z.number) throw errors.withCode("ERR_INVALID_ARG_VALUE", `The "start" argument must come before end. Received ${errors.describe(start)}`);
    this.#add(`Range: ${version(a)} ${a.text}-${z.text}`);
  }

  addSubnet(network, prefix, family = undefined) {
    const a = addressFrom(network, "network", family);
    expectType(prefix, "prefix", "number");
    errors.expectInteger(prefix, "prefix", 0, a.isSix ? 128 : 32);
    this.#add(`Subnet: ${version(a)} ${a.text}/${prefix}`);
  }

  check(address, family = "ipv4") {
    const isText = typeof address === "string" && typeof family === "string";
    if (!isText && !isAddress(address)) expectType(address, "address"), expectType(family, "family");
    const rules = this.#log === undefined ? this.#known : this.#rules;
    if (this.#ranges.length !== 5 * rules.length) this.#ranges = new BigUint64Array(rules.flatMap(rule => rule.range));
    return isText ? isInRanges(this.#ranges, address, family) : isIn(this.#ranges, address);
  }

  get rules() {
    return this.#rules.map(rule => rule.text);
  }
}
errors.arrange(BlockList.prototype, ["constructor"]);
guardMembers(BlockList, BlockList.isBlockList, { enumerable: true, configurable: false });
Object.defineProperty(BlockList, "isBlockList", { __proto__: null, enumerable: true, configurable: false });
Object.defineProperty(BlockList.prototype, Symbol.toStringTag, { __proto__: null, value: "BlockList", configurable: true });
for (const c of [BlockList, SocketAddress]) errors.withoutNew(c, "@ constructor cannot be invoked without 'new'");
const { check } = BlockList.prototype;
const forNatives = {
  textOf: v => factsOf(v)?.text,
  portOf,
  make: (address, port, family) => new SocketAddress({ __proto__: null, address, port, family }),
  isListed: (list, address, family) => Reflect.apply(check, list, [address, family]),
};
Object.assign(exports, { BlockList, SocketAddress, forNatives });
