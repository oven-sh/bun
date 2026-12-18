// Addresses and names, for node:net and node:dns.

const isIPv4 = x => $sys.addressBytes(`${x}`)?.length === 4;
const isIPv6 = x => $sys.addressBytes(`${x}`.replace(/%[0-9a-zA-Z.:-]+$/, ""))?.length === 16;
$provide("internal/net/isIP", { isIPv4, isIPv6, isIP: x => (isIPv4(x) ? 4 : isIPv6(x) ? 6 : 0) });
$provide("answer_jsc.bind.ts:canonicalizeIP", text =>
  $sys.addressText($sys.addressBytes(text.includes(":") ? text.split("%")[0] : text)),
);

/** By the error of getaddrinfo, that of libuv. */
const nameError = error => -([0, 3002, 3008, 3001, 3004, 3007, 3005, 3011, 3010, 3000, 3006][-error] ?? 3004);
$provide("dns_internals.bind.ts:getaddrinfo", (request, name, family, hints, order) => {
  if (!/^[!-~]{1,253}$/.test(name))
    return $engineNative("dns_internals.bind.ts:getaddrinfo")(request, name, family, hints, order);
  const rank = address => order && address.includes(":") === (order === 1);
  const finish = found =>
    found.length
      ? request.oncomplete(
          0,
          found.sort((a, b) => rank(a) - rank(b)),
        )
      : request.oncomplete(nameError(found));
  require("./loop").inThread(finish, $sys.lookUpHost, name, family, hints);
});
const firstOrder = () => $optionValue("--dns-result-order") ?? "verbatim";
$provide("dns_internals.bind.ts:getRuntimeDefaultResultOrderOption", firstOrder);
$provide("dns_internals.bind.ts:preferAsyncStack", () => {});
$provide("dns_internals.bind.ts:setConnectResultOrder", order => {
  module.exports.order = () => order;
  $prelude.callLater("node:dns", "setDefaultResultOrder", order);
});

const MAPPED = "\0\0\0\0\0\0\0\0\0\0\xff\xff";
/** Sixteen characters, which sort as the addresses do. */
function keyOf(address, family = "ipv4") {
  const bytes = typeof address === "string" && $sys.addressBytes(address);
  if (family === "ipv4" && bytes?.length === 4) return MAPPED + bytes.toString("latin1");
  if (family === "ipv6" && bytes?.length === 16) return bytes.toString("latin1");
}
function filled(key, prefix, bit) {
  let out = key.slice(0, prefix >> 3);
  for (let n = out.length, mask = 255 >> (prefix & 7); n < 16; n++, mask = 255)
    out += String.fromCharCode(bit ? key.charCodeAt(n) | mask : key.charCodeAt(n) & ~mask);
  return out;
}
const onReal = (list, name, ...args) => $inEngine("node:net.BlockList").prototype[name].call(list, ...args);
/** Once the engine has seen one, that has the rules. */
class BlockList {
  #rules = [];
  constructor() {
    $prelude.crossesAs(this, this.#makeReal);
  }
  #makeReal() {
    const real = new ($inEngine("node:net.BlockList"))();
    for (const { name, args } of this.#rules) real[name](...args);
    // The engine's modules have to call the method of an heir, or one that the program stores later.
    return Object.defineProperty(real, "check", {
      value: (...args) => this.check(...args),
      writable: true,
      configurable: true,
    });
  }
  #add(name, args, from, to, isAmbiguous) {
    if (!(from <= to) || isAmbiguous || $prelude.crossed(this)) return onReal(this, name, ...args);
    this.#rules.push({ name, args, from, to });
  }
  static isBlockList(x) {
    return x instanceof BlockList;
  }
  addAddress(address, family) {
    this.#add("addAddress", [address, family], keyOf(address, family), keyOf(address, family));
  }
  addRange(start, end, family) {
    const [from, to] = [keyOf(start, family), keyOf(end, family)];
    this.#add(
      "addRange",
      [start, end, family],
      from,
      to,
      family === "ipv6" && from <= MAPPED + "\xff\xff\xff\xff" && to > MAPPED,
    );
  }
  addSubnet(network, prefix, family) {
    const bits = Number.isInteger(prefix) && prefix >= 0 ? prefix + (family === "ipv6" ? 0 : 96) : NaN;
    const key = bits <= 128 ? keyOf(network, family) : undefined;
    this.#add("addSubnet", [network, prefix, family], key && filled(key, bits, 0), key && filled(key, bits, 1));
  }
  check(address, family) {
    const key = keyOf(address, family);
    if (!key || $prelude.crossed(this)) return onReal(this, "check", address, family);
    return this.#rules.some(({ from, to }) => from <= key && key <= to);
  }
  get rules() {
    return $prelude.engine("get", this, "rules");
  }
  toJSON() {
    return onReal(this, "toJSON");
  }
  fromJSON(data) {
    return onReal(this, "fromJSON", data);
  }
}
$provide("BlockList.bind.ts:BlockList", $standsFor(BlockList, "node:net.BlockList"));

module.exports = { nameError, order: firstOrder };
