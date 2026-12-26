// The usual built-ins of the language. They need no library, but the profile also says where their code goes.

import { pick, record, repeat, text } from "./common.js";

function arrays(n) {
  const [list, isOdd] = [Array.from({ length: 5 }, (_, at) => n - at), x => x % 2];
  (list.push(1, 2), list.pop(), list.unshift(n), list.shift(), list.splice(1, 1, n), list.slice(1), list.at(-1));
  (list.map(isOdd), list.filter(isOdd), list.forEach(isOdd), list.some(isOdd), list.every(isOdd), list.reduce(isOdd));
  (list.find(isOdd), list.findIndex(isOdd), list.indexOf(n), list.lastIndexOf(n), list.includes(text(n)));
  (list.concat(list, n), [list].flat(), list.flatMap(x => [x]), list.reverse(), list.join(" "), String(list));
  (list.sort((a, b) => a - b), list.map(String).sort(), new Array(n % 5).fill(0), Array.isArray(list));
  return [...list.entries(), ...list.keys(), ...list.values(), list[Symbol.iterator]().next(), Array.from(list)];
}
function objects(n) {
  const o = Object.assign(Object.create(record(n)), record(n + 1));
  Object.defineProperty(o, "first", pick([{ value: n }, { get: () => n, enumerable: true }], n));
  Object.defineProperties({}, Object.getOwnPropertyDescriptors(o));
  (Object.keys(o), Object.values(o), Object.fromEntries(Object.entries(o)), Object.getOwnPropertyNames(o));
  (Object.getOwnPropertyDescriptor(o, "first"), Object.getOwnPropertySymbols(o), Reflect.ownKeys(o));
  (Object.hasOwn(o, "n"), o.hasOwnProperty("n"), o.propertyIsEnumerable("n"), o.toString.call(pick([o, [], n], n)));
  (Object.setPrototypeOf({}, Object.getPrototypeOf(o)), Object.freeze(o), Object.seal(record(n)));
  (Symbol(text(n)), Symbol.for(text(n)), new Proxy(o, { get: Reflect.get }).n);
  (text.bind(null, n)(), text.apply(null, [n]), text.call(null, n), Reflect.apply(text, null, [n]));
  (JSON.parse(JSON.stringify(o)), JSON.stringify(o, null, 2), String(new TypeError(text(n), { cause: o })));
}
function collections(n) {
  const [o, map, set] = [record(n), new Map([[n, n]]), new Set([n, text(n)])];
  for (const all of [map.set(o, n), set.add(o)]) {
    (all.has(o), all.delete(o), all.forEach(String), all.size, all.keys().next(), Array.from(all));
    ([...all.values(), ...all.entries()], new all.constructor(all).clear());
  }
  (map.get(n), new WeakMap().set(o, n).get(o), new WeakSet().add(o).has(o));
  for (const View of [Uint8Array, Uint16Array, Uint32Array, Int32Array, Float64Array])
    new View(8)
      .fill(n)
      .subarray(1)
      .slice(1)
      .set(new View([n]));
}
function strings(n) {
  const s = text(n);
  (s.slice(1), s.substring(1), s.substr(1), s.charAt(1), s.codePointAt(0), s.split(" "), s.repeat(2), s.concat(s));
  (s.indexOf("a"), s.lastIndexOf("a"), s.includes("a"), s.startsWith("a"), s.endsWith("a"), [...s]);
  (s.trim(), s.trimStart(), s.trimEnd(), s.padStart(9), s.padEnd(9, "."), s.toLowerCase(), s.toUpperCase());
  (s.replace("a", "b"), s.replaceAll("a", "b"), String.fromCharCode(n), String.fromCodePoint(n));
  decodeURIComponent(encodeURIComponent(s));
  (Number(s), parseInt(s), parseFloat(s), Number.isInteger(n), isNaN(s), n.toString(16), (n / 3).toFixed(2));
  (Math.max(...[n, 1]), Math.min(...[n, 1]), String(BigInt(n)), new Date(new Date(n).toISOString()).getTime());
}
function patterns(n) {
  const s = text(n);
  for (const pattern of [/(\w)\s*/, /\d/g, new RegExp("^(a|[b-s]+)?(?:\\s*|.{1,2})(?=\\d)" + n, pick(["g", "i"], n))]) {
    (pattern.test(s), pattern.exec(s), s.match(pattern), s.search(pattern), s.split(pattern));
    (s.replace(pattern, "$1"), s.replace(pattern, String), pattern.source, pattern.flags);
  }
  return [...s.matchAll(/\d/g)];
}

await repeat(100, n => [arrays, objects, collections, strings, patterns].forEach(f => f(n)));
