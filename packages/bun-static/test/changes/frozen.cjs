// Has other code restrict built-ins, and prints what the program can still do to them.
const vm = require("node:vm");

const [how, ...texts] = process.argv.slice(2);
for (const text of texts) {
  if (how === "script") vm.runInThisContext(text);
  if (how === "context") vm.runInNewContext(text, { Object, Array, Error, Function, Map, Uint8Array, JSON });
  // That name leaves it to the engine.
  if (how === "text") new Function("/* bun:jsc */" + text)();
  if (how === "file") require(text);
}

const holders = {
  object: Object.prototype,
  function: Function.prototype,
  array: Array.prototype,
  error: Error.prototype,
  map: Map.prototype,
  typed: Object.getPrototypeOf(Uint8Array.prototype),
  method: Object.prototype.toString,
  url: URL.prototype,
  Object,
  JSON,
};
const key = "added" + texts.length;
for (const [name, o] of Object.entries(holders)) {
  // A sealed program would throw otherwise.
  if (!Object.isExtensible(o)) o[key] = 1;
  console.log(name, Object.isExtensible(o), Object.isSealed(o), Object.isFrozen(o), o[key], delete o[key]);
}
for (const o of [Object.prototype, Array.prototype]) {
  const { writable, configurable } = Object.getOwnPropertyDescriptor(o, "toLocaleString");
  console.log(writable, configurable);
}
try {
  require("./missing.cjs");
} catch (error) {
  console.log(error.code);
}
import("./missing" + texts.slice(9) + ".mjs").catch(error => console.log(error.code));
