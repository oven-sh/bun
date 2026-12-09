"use strict";
// What is left of the globals of the web platform

const navigator = {
  get userAgent() {
    return "Bun/" + Bun.version;
  },
  get platform() {
    return "Linux x86_64";
  },
  get hardwareConcurrency() {
    return require("internal/os").allowedCpus();
  },
};
Object.defineProperty(navigator, Symbol.toStringTag, { __proto__: null, value: "Navigator", configurable: true });

function reportError(error) {
  if (arguments.length > 0) binding.reportError(error);
}

function stylizeWithColor(str, styleType) {
  const inspect = require("internal/bun/util/inspect").inspect;
  const style = inspect.styles[styleType];
  if (typeof style === "function") return style(str);
  const color = inspect.colors[style];
  return color === undefined ? str : `\u001b[${color[0]}m${str}\u001b[${color[1]}m`;
}

function stylizeWithNoColor(str) {
  return str;
}

Object.assign(exports, { stylizeWithColor, stylizeWithNoColor });
Object.assign(exports, binding.events(), { navigator, reportError, postMessage(message) {} });
