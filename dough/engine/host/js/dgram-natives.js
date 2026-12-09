"use strict";
// What node:dgram finds in native code in Bun
const general = require("internal/net-natives");
const natives = Object.assign(Object.create(general.$natives), binding.net().datagrams, { ecanceledErrorCode: -125 });
const $putByIdDirectPrivate = (o, name, value) => (o[binding.privateName(name)] = value);
module.exports = Object.create(general, { $natives: { __proto__: null, value: natives }, $putByIdDirectPrivate: { __proto__: null, value: $putByIdDirectPrivate } });

natives.dgramGuessHandleType = fd => {
  const fs = binding.fs();
  try {
    const stats = fs.fstatSync(fd);
    if (stats.isSocket()) return natives.kindOfSocket(fd);
    return stats.isFIFO() ? "PIPE" : require("tty").isatty(fd) ? "TTY" : stats.isCharacterDevice() || stats.isFile() ? "FILE" : "UNKNOWN";
  } catch {
    return "UNKNOWN";
  }
};
