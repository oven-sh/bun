"use dough";
import { isIPv4, isIPv6 } from "node:net";

const errors = require("internal/errors"), MAPPED = 0xffffn << 32n;

function numberOf(text, family) {
  if (family === "ipv4") return isIPv4(text) ? text.split(".").reduce((sum, part) => (sum << 8n) | BigInt(part), 0n) : undefined;
  if (!isIPv6(text)) return undefined;
  const plain = text.split("%")[0].replace(/\d+\.[\d.]+$/, end => numberOf(end, "ipv4").toString(16).padStart(8, "0").replace(/^..../, "$&:"));
  const [left, right = []] = plain.split("::").map(half => (half === "" ? [] : half.split(":")));
  return [...left, ...Array(8 - left.length - right.length).fill("0"), ...right].reduce((sum, part) => (sum << 16n) | BigInt("0x" + part), 0n);
}

function textOf(number, family) {
  if (family === "ipv4") return [24n, 16n, 8n, 0n].map(by => (number >> by) & 255n).join(".");
  if (number >> 32n === 0xffffn) return "::ffff:" + textOf(number, "ipv4");
  if (number >> 32n === 0n && number > 0xffffn) return "::" + textOf(number, "ipv4");
  const all = [112n, 96n, 80n, 64n, 48n, 32n, 16n, 0n].map(by => ((number >> by) & 0xffffn).toString(16)).join(":");
  const [longest] = (all.match(/(?<![^:])0(:0)+(?![^:])/g) ?? []).sort((a, b) => b.length - a.length);
  return longest === undefined ? all : all.replace(new RegExp("(^|:)" + longest + "(:|$)"), "::");
}

function familyOf(family, name) {
  errors.expectString(family, name);
  if (/^ipv[46]$/i.test(family)) return family.toLowerCase();
  throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The ${name.includes(".") ? "property" : "argument"} "${name}" is invalid. Expected 'ipv4' or 'ipv6', received ${$$described(family)}`);
}

const numbers = new WeakMap();

export class SocketAddress {
  #address;
  #family;
  #port;
  #flowlabel;

  constructor(options = {}) {
    errors.expectObject(options, "options");
    const family = familyOf(options.family ?? "ipv4", "options.family"), { address = family === "ipv4" ? "127.0.0.1" : "::", port = 0, flowlabel = 0 } = options;
    errors.expectString(address, "options.address");
    if (!(Number.isInteger(port) && port >= 0 && port < 65536)) throw $$coded("RangeError", "ERR_SOCKET_BAD_PORT", `The "options.port" argument must be a valid IP port number. Got ${$$described(port)}.`);
    errors.expectInteger(flowlabel, "options.flowlabel", 0, 4294967295);
    const number = numberOf(address, family);
    if (number === undefined) throw $$coded("Error", "ERR_INVALID_ADDRESS", "Invalid socket address");
    numbers.set(this, number);
    [this.#address, this.#family, this.#port, this.#flowlabel] = [address.split("%")[0], family, port, family === "ipv4" ? 0 : flowlabel];
  }

  static isSocketAddress(x) {
    return numbers.has(x);
  }

  static parse(input) {
    errors.expectString(input, "input");
    if (!URL.canParse("http://" + input)) return undefined;
    const { hostname, port } = new URL("http://" + input);
    if (hostname[0] === "[") return new SocketAddress({ address: hostname.slice(1, -1), family: "ipv6", port: +port });
    return isIPv4(hostname) ? new SocketAddress({ address: hostname, port: +port }) : undefined;
  }

  get address() {
    return this.#address;
  }

  get family() {
    return this.#family;
  }

  get port() {
    return this.#port;
  }

  get flowlabel() {
    return this.#flowlabel;
  }

  toJSON() {
    return { address: this.address, family: this.family, port: this.port, flowlabel: this.flowlabel };
  }
}

function addressOf(x, family, name) {
  if (numbers.has(x)) return x;
  if (typeof x !== "string") throw $$coded("TypeError", "ERR_INVALID_ARG_TYPE", `The "${name}" property must be of type string, got ${typeof x}`);
  return new SocketAddress({ address: x, family: familyOf(family, "family") });
}

/** An address of the shorter kind is also one of the longer. */
const wide = it => (it.family === "ipv4" ? MAPPED | numbers.get(it) : numbers.get(it)), kindOf = it => (it.family === "ipv4" ? "IPv4 " : "IPv6 ");
const shown = it => textOf(numbers.get(it), it.family);

export class BlockList {
  #rules = [];

  static isBlockList(x) {
    return x instanceof BlockList;
  }

  addAddress(address, family = "ipv4") {
    const it = addressOf(address, family, "address");
    this.#rules.unshift({ from: wide(it), to: wide(it), text: "Address: " + kindOf(it) + shown(it) });
  }

  addRange(start, end, family = "ipv4") {
    const first = addressOf(start, family, "start"), last = addressOf(end, family, "end");
    if (wide(first) > wide(last)) throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The "start" argument must come before end. Received ${$$described(start)}`);
    this.#rules.unshift({ from: wide(first), to: wide(last), text: `Range: ${kindOf(first)}${shown(first)}-${shown(last)}` });
  }

  addSubnet(network, prefix, family = "ipv4") {
    const it = addressOf(network, family, "network"), bits = it.family === "ipv4" ? 32 : 128;
    errors.expectInteger(prefix, "prefix", 0, bits);
    const rest = BigInt(bits - prefix), from = (wide(it) >> rest) << rest;
    this.#rules.unshift({ from, to: from + (1n << rest) - 1n, text: `Subnet: ${kindOf(it)}${shown(it)}/${prefix}` });
  }

  check(address, family = "ipv4") {
    if (typeof address === "string" && (!/^ipv[46]$/i.test(family) || numberOf(address, family.toLowerCase()) === undefined)) return false;
    const at = wide(addressOf(address, family, "address"));
    return this.#rules.some(rule => rule.from <= at && at <= rule.to);
  }

  get rules() {
    return this.#rules.map(rule => rule.text);
  }
}

$$lacks(SocketAddress.prototype, "addrfamily");
