// From Bun's src/js/internal/http/FakeSocket by tools/port-node.ts
"use strict";
var { Duplex } = require("internal/bun/stream"), FakeSocket = class Socket extends Duplex {
  bytesRead = 0;
  bytesWritten = 0;
  connecting = !1;
  timeout = 0;
  isServer = !1;
  #address = {};
  _httpMessage;
  constructor(httpMessage) {
    super();
    this._httpMessage = httpMessage;
  }
  address() {
    return this.#address;
  }
  get bufferSize() {
    return this.writableLength;
  }
  connect(_port, _host, _connectListener) {
    return this;
  }
  _onTimeout = function() {
    this.emit("timeout");
  };
  get localAddress() {
    return this.address() ? "127.0.0.1" : void 0;
  }
  get localFamily() {
    return "IPv4";
  }
  get localPort() {
    return 80;
  }
  get pending() {
    return this.connecting;
  }
  _read(_size) {}
  get readyState() {
    if (this.connecting)
      return "opening";
    if (this.readable)
      return this.writable ? "open" : "readOnly";
    else
      return this.writable ? "writeOnly" : "closed";
  }
  ref() {
    return this;
  }
  get remoteAddress() {
    return this.address()?.address;
  }
  set remoteAddress(val) {
    this.address().address = val;
  }
  get remotePort() {
    return this.address()?.port;
  }
  set remotePort(val) {
    this.address().port = val;
  }
  get remoteFamily() {
    return this.address()?.family;
  }
  set remoteFamily(val) {
    this.address().family = val;
  }
  resetAndDestroy() {
    return this;
  }
  setKeepAlive(_enable = !1, _initialDelay = 0) {
    return this;
  }
  setNoDelay(_noDelay = !0) {
    return this;
  }
  setTimeout(_timeout, _callback) {
    return this;
  }
  unref() {
    return this;
  }
  _write(_chunk, _encoding, callback) {
    callback();
  }
  destroy() {
    return this._httpMessage?.destroy?.(), super.destroy();
  }
};
Object.defineProperty(FakeSocket, "name", { value: "Socket" });
var in_default = {
  FakeSocket
};
module.exports = in_default;
