// From Bun's src/js/builtins/Ipc by tools/port-node.ts
"use strict";
const { $ERR_INVALID_HANDLE_TYPE, $natives } = require("internal/node-natives");
function serialize(message, handle, options) {
  let net = require("net");
  if (handle instanceof net.Server) {
    if (handle[require("internal/bun/net/symbols").kRealListen])
      throw $ERR_INVALID_HANDLE_TYPE();
    let native = handle._handle;
    if (!native)
      return null;
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "net.Server" }];
  }
  if (handle instanceof net.Socket) {
    if (typeof handle[Symbol.for("::buntls::")] === "function")
      throw $ERR_INVALID_HANDLE_TYPE();
    let native = handle._handle;
    if (!native)
      return null;
    if (!options?.keepOpen) {
      let server = handle._server;
      if (server)
        server._connections--, server._emitCloseIfDrained?.(), handle._server = void 0;
      handle.setTimeout(0), native.data = void 0, handle._handle = null;
    }
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "net.Socket" }];
  }
  if (handle instanceof require("dgram").Socket) {
    let { kStateSymbol } = require("internal/bun/dgram"), native = handle[kStateSymbol]?.handle?.socket;
    if (!native)
      return null;
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "dgram.Socket", dgramType: handle.type }];
  }
  throw $ERR_INVALID_HANDLE_TYPE();
}
function parseHandle(target, serialized, fd) {
  let emit = $natives.emitHandleIPCMessage, net = require("net");
  switch (serialized.type) {
    case "net.Server": {
      let server = new net.Server;
      server.listen({ fd, exclusive: !0 }, () => {
        emit(target, serialized.msg, server);
      });
      return;
    }
    case "net.Socket": {
      let socket = new net.Socket({ readable: !0, writable: !0 });
      return socket.connect({ fd, fdIsRawSocket: !0 }), () => emit(target, serialized.msg, socket);
    }
    case "dgram.Native": {
      let { UDP } = require("internal/bun/dgram"), wrap = new UDP, err = wrap.open(fd);
      if (err)
        throw Error(`failed to open received dgram handle: ${err}`);
      return () => emit(target, serialized.msg, wrap);
    }
    case "dgram.Socket": {
      let socket = new (require("dgram")).Socket(serialized.dgramType || "udp4");
      socket.bind({ fd, exclusive: !0 }, () => {
        emit(target, serialized.msg, socket);
      });
      return;
    }
    default:
      throw Error("failed to parse handle");
  }
}
function tagAdvancedBuffers(message) {
  return require("internal/bun/serialization_buffers").tagBuffers(message);
}
function restoreAdvancedBuffers(envelope) {
  return require("internal/bun/serialization_buffers").restoreBuffers(envelope);
}
module.exports = {
  parseHandle,
  restoreAdvancedBuffers,
  serialize,
  tagAdvancedBuffers
};

// From src/js/builtins/Ipc.ts:
// have to use jsdoc type definitions because bundle-functions is based on regex
