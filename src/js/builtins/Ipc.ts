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
export function serialize(message: unknown, handle: unknown, options: unknown, hasStaticTier: boolean) {
  // packages/bun-static has a node:net of its own, whose handles are no native objects.
  // A trap of a Proxy around one of its servers does not find the member.
  const key = hasStaticTier && Symbol.for("::bunStaticSend::");
  const serializeStatic = key && ((handle as object)[key] ?? $getPrototypeOf(handle)?.[key]);
  if (serializeStatic) {
    const sent = serializeStatic.$call(handle, (options as IpcSendOptions | undefined)?.keepOpen);
    if (sent === undefined || (sent && !sent.type)) throw $ERR_INVALID_HANDLE_TYPE();
    return (
      sent && [
        sent.native,
        { cmd: "NODE_HANDLE", msg: message, type: sent.type, ...sent.details },
        sent.fd,
        sent.closes,
      ]
    );
  }
  const net = require("node:net");
  if (handle instanceof net.Server) {
    // The handle of an https.Server is none that a net.Server can adopt.
    if (handle[require("internal/net/symbols").kRealListen]) throw $ERR_INVALID_HANDLE_TYPE();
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
    }
    return [native, { cmd: "NODE_HANDLE", msg: message, type: "net.Socket" }];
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
      return () => emit(target, serialized.msg, socket);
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
 * internal/serialization_buffers (shared with node:v8 serialize/deserialize).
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
