"use strict";
// Those of util.types, where no program can replace them
module.exports = Object.assign(binding.newTests(), {
  isKeyObject(v) {
    return require("internal/crypto-keys").keys.has(v);
  },
  isCryptoKey(v) {
    return require("internal/crypto-keys").ofCryptoKeys.has(v);
  },
  isEventTarget(v) {
    return v !== globalThis && require("internal/web").listenersOf(v, "") !== undefined;
  },
});
