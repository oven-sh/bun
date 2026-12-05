// have to use jsdoc type definitions because bundle-functions is based on regex
/** What this file reads of a `dgram.Socket` (node/dgram.ts). */
interface UDPSocket {
  type: "udp4" | "udp6";
}
interface IpcSendOptions {
  keepOpen?: boolean;
}
/**
 * @typedef {Object} Serialized
 * @property {"NODE_HANDLE"} cmd
 * @property {"net.Socket" | "net.Server" | "dgram.Socket"} type
 */
/**
 * @typedef {import("node:net").Server | import("node:net").Socket | import("node:dgram").Socket} Handle
 */
/**
 * @param {unknown} message
 * @param {Handle} handle
 * @returns {[unknown, Serialized] | null}
 */
// `handle` and `options` are the caller's second and third argument as they came. `options` can be the callback.
export function serialize(message: unknown, handle: unknown, options: unknown) {
  const net = require("node:net");
  if (handle instanceof net.Server) {
    // The handle of an https.Server is none that a net.Server can adopt.
    if (handle[require("internal/net/symbols").kHTTPRealListen]) throw $ERR_INVALID_HANDLE_TYPE();
    const native = handle._handle;
    if (!native) return null;
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "net.Server" }];
  }
  if (handle instanceof net.Socket) {
    // Only plain TCP sockets cross processes; a TLS session cannot (node: ERR_INVALID_HANDLE_TYPE).
    if (typeof handle[Symbol.for("::buntls::")] === "function") throw $ERR_INVALID_HANDLE_TYPE();
    const native = handle._handle;
    if (!native) return null;
    if (!(options as IpcSendOptions | undefined)?.keepOpen) {
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js#L120-L148
      // Not `server`, which emit('connection') on an http.Server points away from the one that counted the socket.
      const server = handle._server;
      if (server) {
        server._connections--;
        server._emitCloseIfDrained?.();
        // node:http destroys the socket once its handle has gone out, which must not count again.
        handle._server = undefined;
      }
      handle.setTimeout(0);
      (native as $Node.SocketHandle<unknown>).data = undefined;
      handle._handle = null;
      require("internal/shared").childProcessInternals.releaseHTTPParser?.(handle);
      (handle as any)._httpMessage?.detachSocket(handle);
    }
    const key = require("internal/socket_list").takeKey(handle);
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "net.Socket", key }];
  }
  if (handle instanceof net.BoundSocket) {
    if (handle.isPipe) throw $ERR_INVALID_HANDLE_TYPE();
    const bound = new (require("internal/net/bound_handle").BoundHandle)();
    bound.fd = (handle as any)[require("internal/worker/js_transferable").kTransfer]().data.fd;
    return [bound, { cmd: "NODE_HANDLE", msg: message, type: "net.BoundSocket" }, bound.fd, true];
  }
  const owner = (handle as object)[require("internal/async_hooks_tick").symbols.owner_symbol];
  if (owner instanceof net.Server && owner._handle === handle) {
    return [handle, { cmd: "NODE_HANDLE", msg: message, type: "net.Native" }];
  }
  if (handle instanceof require("internal/net/bound_handle").BoundHandle) {
    return [handle, { cmd: "NODE_HANDLE", msg: message, type: "net.Native" }, (handle as { fd: number }).fd];
  }
  if (handle instanceof require("node:dgram").Socket) {
    const { kStateSymbol } = require("internal/dgram");
    const native = handle[kStateSymbol]?.handle?.socket;
    if (!native) return null;
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "dgram.Socket", dgramType: (handle as UDPSocket).type }];
  }
  throw $ERR_INVALID_HANDLE_TYPE();
}
/**
 * @param {Serialized} serialized
 * @returns {(() => void) | undefined} what delivers the message now, once the caller has let go of `fd`
 */
export function parseHandle(target: $Bindgen.Subprocess | null, serialized: $Node.SerializedIPCHandle, fd: number) {
  const emit: (target: $Bindgen.Subprocess | null, message: unknown, handle: object) => void = $bindgen(
    "ipc_host.bind.ts",
    "emitHandleIPCMessage",
  );
  const net = require("node:net");
  // const dgram = require("node:dgram");
  switch (serialized.type) {
    case "net.Server": {
      const server = new net.Server();
      server.listen({ fd, exclusive: true }, () => {
        emit(target, serialized.msg, server);
      });
      return;
    }
    case "net.Socket": {
      const socket = new net.Socket({ readable: true, writable: true });
      socket.connect({ fd, fdIsRawSocket: true });
      const { key } = serialized;
      if (key) {
        const socketList = require("internal/socket_list");
        socketList.setKey(socket, key);
        // A ChildProcess does this when it is handed the socket.
        if (target === null) socketList.didReceiveFromParent(socket);
      }
      return () => emit(target, serialized.msg, socket);
    }
    case "net.BoundSocket": {
      const bound = new (net as any)._TransferredBoundSocket();
      bound[require("internal/worker/js_transferable").kDeserialize](require("internal/net/bound_handle").open(fd));
      return () => emit(target, serialized.msg, bound);
    }
    case "net.Native": {
      const handle = require("internal/net/bound_handle").open(fd);
      return () => emit(target, serialized.msg, handle);
    }
    case "dgram.Native": {
      // A non-reading UDP handle (cluster-shared dgram socket): wrap the
      // received descriptor so the cluster child can adopt it.
      const { UDP } = require("internal/dgram");
      const wrap = new UDP();
      const err = wrap.open(fd);
      if (err) throw new Error(`failed to open received dgram handle: ${err}`);
      return () => emit(target, serialized.msg, wrap);
    }
    case "dgram.Socket": {
      // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/child_process.js handleConversion['dgram.Socket'].got
      const dgram = require("node:dgram");
      const socket = new dgram.Socket(serialized.dgramType || "udp4");
      socket.bind({ fd, exclusive: true }, () => {
        emit(target, serialized.msg, socket);
      });
      return;
    }
    default: {
      throw new Error("failed to parse handle");
    }
  }
}

/**
 * Advanced-mode IPC Buffer tagging; the mechanism lives in
 * internal/serialization_buffers.
 * Returns null when the message holds no Buffers so the caller keeps the bare
 * wire format (and its zero-walk ack fast paths).
 *
 * @param {unknown} message
 * @returns {[unknown, unknown[]] | null}
 */
export function tagAdvancedBuffers(message: unknown) {
  return require("internal/serialization_buffers").tagBuffers(message);
}

/**
 * Receive side of tagAdvancedBuffers.
 *
 * @param {unknown} envelope
 * @returns {unknown}
 */
export function restoreAdvancedBuffers(envelope: unknown) {
  return require("internal/serialization_buffers").restoreBuffers(envelope);
}
