"use strict";
Object.defineProperty(module, "exports", { value: { fixed: 1 }, writable: false, configurable: false });
try {
  module.exports = { other: 2 };
} catch (e) {
  globalThis.refused = e.constructor.name;
}
