// From Bun's src/js/internal/dgram by tools/port-node.ts
"use strict";
const { $natives } = require("internal/dgram-natives");
var newSocketFd = $natives.dgramNewSocketFd, bindFd = $natives.dgramBindFd, getSockNameFd = $natives.dgramGetSockNameFd, guessHandleTypeFd = $natives.dgramGuessHandleType, adoptFd = $natives.dgramAdoptFd, closeFd = $natives.dgramCloseFd, kStateSymbol = Symbol("state symbol");
function uvErrno(err, fallback) {
  return typeof err?.errno === "number" && err.errno < 0 ? err.errno : fallback;
}

class UDP {
  #fd = -1;
  get fd() {
    return this.#fd;
  }
  bind(address, port, flags) {
    return this.#bind(address, port, flags, !1);
  }
  bind6(address, port, flags) {
    return this.#bind(address, port, flags, !0);
  }
  #bind(address, port, flags, ipv6) {
    try {
      if (this.#fd < 0)
        this.#fd = newSocketFd(ipv6, !1);
      return bindFd(this.#fd, address || (ipv6 ? "::" : "0.0.0.0"), port || 0, flags || 0), 0;
    } catch (err) {
      return uvErrno(err, -22);
    }
  }
  open(fd) {
    if (guessHandleType(fd) !== "UDP")
      return -22;
    try {
      adoptFd(fd);
    } catch (err) {
      return uvErrno(err, -22);
    }
    return this.#fd = fd, 0;
  }
  getsockname(out) {
    if (this.#fd < 0)
      return -9;
    try {
      let { address, port, family } = getSockNameFd(this.#fd);
      return out.address = address, out.port = port, out.family = family, 0;
    } catch (err) {
      return uvErrno(err, -9);
    }
  }
  close(cb) {
    if (this.#fd >= 0)
      closeFd(this.#fd), this.#fd = -1;
    if (typeof cb === "function")
      process.nextTick(cb);
    return 0;
  }
  ref() {}
  unref() {}
  hasRef() {
    return !0;
  }
}
function isInt32(value) {
  return value === (value | 0);
}
function _createSocketHandle(address, port, addressType, fd, flags) {
  let handle = new UDP, err;
  if (typeof fd === "number" && isInt32(fd) && fd > 0)
    if (guessHandleType(fd) !== "UDP")
      err = -22;
    else
      err = handle.open(fd);
  else if (port || address)
    err = addressType === "udp6" ? handle.bind6(address, port || 0, flags) : handle.bind(address, port || 0, flags);
  if (err)
    return handle.close(), err;
  return handle;
}
function guessHandleType(fd) {
  if (typeof fd !== "number" || !isInt32(fd) || fd < 0)
    return "UNKNOWN";
  return guessHandleTypeFd(fd);
}
var in_default = {
  kStateSymbol,
  UDP,
  _createSocketHandle,
  guessHandleType
};
module.exports = in_default;
