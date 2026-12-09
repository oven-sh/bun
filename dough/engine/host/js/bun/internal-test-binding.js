// From Bun's src/js/internal/test/binding by tools/port-node.ts
"use strict";
const { $natives, $processBindingConstants } = require("internal/dgram-natives");
var agent = require("internal/bun/trace_events"), newRawSocketFd = $natives.dgramNewSocketFd, listenRawFd = $natives.dgramListenFd, closeRawFd = $natives.dgramCloseFd;

class TestTCPWrap {
  #fd = -1;
  constructor(_type) {
    this.#fd = newRawSocketFd(!1, !0);
  }
  get fd() {
    return this.#fd;
  }
  listen() {
    try {
      return listenRawFd(this.#fd), 0;
    } catch (err) {
      return typeof err?.errno === "number" && err.errno < 0 ? err.errno : -1;
    }
  }
  close() {
    if (this.#fd >= 0)
      closeRawFd(this.#fd), this.#fd = -1;
  }
}
var { isInsideNodeModules } = require("internal/bun/shared");
function safeGetenv(name) {
  return process.env[name];
}
var cachedUvBinding;
function nghttp2ErrorString(code) {
  let { NghttpError } = require("http2")[Symbol.for("::bunhttp2internals::")].util;
  return new NghttpError(code).message;
}

class Http2Session {
}

class Http2Stream {
}
function internalBinding(name) {
  switch (name) {
    case "trace_events":
      return {
        trace: agent.trace,
        isTraceCategoryEnabled: agent.isTraceCategoryEnabled,
        getCategoryEnabledBuffer: agent.getCategoryEnabledBuffer
      };
    case "constants":
      return $processBindingConstants;
    case "quic":
      return require("internal/quic/binding");
    case "uv": {
      if (cachedUvBinding === void 0) {
        let errmap = require("util").getSystemErrorMap();
        cachedUvBinding = {
          ...process.binding("uv"),
          getErrorMessage: function getErrorMessage(n) {
            let entry = errmap.get(n);
            return entry !== void 0 ? entry[1] : `Unknown system error ${n}`;
          }
        };
      }
      return cachedUvBinding;
    }
    case "credentials":
      return { safeGetenv };
    case "buffer": {
      let { kMaxLength, kStringMaxLength } = require("buffer");
      return { kMaxLength, kStringMaxLength };
    }
    case "http2":
      return {
        Http2Session,
        Http2Stream,
        constants: require("http2").constants,
        nghttp2ErrorString
      };
    case "udp_wrap":
      return { UDP: require("internal/bun/dgram").UDP };
    case "tcp_wrap":
      return { TCP: TestTCPWrap, constants: { SOCKET: 0, SERVER: 1 } };
    case "util":
      return { isInsideNodeModules };
    case "cares_wrap":
      return require("internal/bun/dns").cares;
    case "icu": {
      let icu = $natives.createNodeICUBinding;
      return icu.hasConverter = function hasConverter(label) {
        try {
          return new TextDecoder(label), !0;
        } catch {
          return !1;
        }
      }, icu;
    }
    default: {
      let err = Error(`internalBinding("${name}") is not implemented in Bun`);
      throw err.code = "ERR_INVALID_MODULE", err;
    }
  }
}
var in_default = { internalBinding };
module.exports = in_default;
