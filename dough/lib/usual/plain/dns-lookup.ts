"use dough";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";

const errors = require("internal/errors");
let order = "verbatim";

export const servers = { ask: name => $$lacking() };

function isUnknown(hostname, errno) {
  const code = errno === -3001 ? "EAI_AGAIN" : "ENOTFOUND";
  return Object.assign(new Error(`getaddrinfo ${code} ${hostname}`), { code, errno, syscall: "getaddrinfo", hostname });
}

function known(name) {
  if (isIP(name)) return [name];
  const lines = readFileSync("/etc/hosts", "utf8").split("\n").map(it => it.split("#")[0].trim().split(/\s+/));
  const found = lines.filter(([, ...names]) => names.some(it => it.toLowerCase() === name.toLowerCase())).map(([address]) => address);
  const all = found.length > 0 ? found : servers.ask(name);
  if (typeof all === "number") throw isUnknown(name, all);
  return [...new Set([...all.filter(it => it === "::1"), ...all])];
}

export function addressesOf(name, options = {}) {
  errors.expectString(name, "hostname");
  const { family = 0, all = false, order: wanted = order } = typeof options === "number" ? { family: options } : options, kind = { IPv4: 4, IPv6: 6 }[family] ?? family;
  errors.expectOneOf(kind, "options.family", [0, 4, 6]);
  return $$offThread(() => {
    const found = known(name).map(address => ({ address, family: isIP(address) })).filter(it => kind === 0 || isIP(name) || it.family === kind);
    if (found.length === 0) throw isUnknown(name, -3007);
    if (wanted !== "verbatim") found.sort((a, b) => (wanted === "ipv4first" ? a.family - b.family : b.family - a.family));
    return all ? found : found[0];
  });
}

export function lookup(name, options, done) {
  if (typeof options === "function") [options, done] = [undefined, options];
  errors.expectString(name, "hostname");
  errors.expectFunction(done, "callback");
  addressesOf(name, options).then(found => process.nextTick(() => (Array.isArray(found) ? done(null, found) : done(null, found.address, found.family))), e => process.nextTick(done, e));
}

lookup[Symbol.for("nodejs.util.promisify.custom")] = addressesOf;

export function getDefaultResultOrder() {
  return order;
}

export function setDefaultResultOrder(value) {
  errors.expectOneOf(value, "dnsOrder", ["ipv4first", "ipv6first", "verbatim"]);
  order = value;
}
