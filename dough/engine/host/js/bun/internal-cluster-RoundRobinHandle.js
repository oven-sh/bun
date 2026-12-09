// From Bun's src/js/internal/cluster/RoundRobinHandle by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var { append, init, isEmpty, peek, remove } = require("internal/bun/linkedlist"), { kHandle } = require("internal/bun/shared"), net, sendHelper = $natives.sendHelperPrimary, uvTranslateSysError = $natives.uvTranslateSysError, { UV_EINVAL } = process.binding("uv"), ArrayIsArray = Array.isArray;
class RoundRobinHandle {
  key;
  all;
  free;
  handles;
  handle;
  server;
  listening;
  inFlight;
  errno = 0;
  constructor(key, address, { port, fd, flags, backlog, readableAll, writableAll }) {
    net ??= require("net"), this.key = key, this.all = /* @__PURE__ */ new Map, this.free = /* @__PURE__ */ new Map, this.handles = init(Object.create(null)), this.handle = null, this.listening = !1, this.inFlight = /* @__PURE__ */ new Map, this.server = net.createServer({ pauseOnConnect: !0, allowHalfOpen: !0 }, RoundRobinHandle.prototype.onServerConnection.bind(this));
    try {
      if (fd >= 0)
        this.server.listen({ fd, backlog });
      else if (port >= 0)
        this.server.listen({
          port,
          host: address,
          ipv6Only: !!(flags & 1),
          backlog
        });
      else
        this.server.listen({
          path: address,
          backlog,
          readableAll,
          writableAll
        });
    } catch {
      this.errno = UV_EINVAL;
    }
    this.server.once("listening", RoundRobinHandle.prototype.onServerListening.bind(this));
  }
  onServerConnection(socket) {
    let handle = makeAcceptedHandle(socket);
    socket.on("error", noop), socket.once("close", RoundRobinHandle.prototype.onAcceptedSocketClose.bind(this, handle)), this.distribute(0, handle);
  }
  onAcceptedSocketClose(handle) {
    remove(handle);
    let inFlight = this.inFlight;
    for (let [id, pending] of inFlight)
      if (pending === handle) {
        inFlight.delete(id);
        let worker = this.all.get(id);
        if (worker !== void 0)
          this.handoff(worker);
        break;
      }
  }
  onServerListening() {
    this.listening = !0, this.handle = this.server._handle;
  }
  add(worker, send) {
    this.all.set(worker.id, worker);
    let { errno } = this;
    if (errno)
      return send(errno, null, null);
    let done = () => {
      if (this.handle.getsockname && typeof this.server.address() === "object") {
        let out = {};
        this.handle.getsockname(out), send(null, { sockname: out }, null);
      } else
        send(null, null, null);
      this.handoff(worker);
    };
    if (this.listening)
      return done();
    this.server.once("listening", done), this.server.once("error", (err) => {
      let raw = typeof err.errno === "number" && err.errno !== 0 ? err.errno : null;
      send(raw != null ? uvTranslateSysError(raw) : UV_EINVAL, null, null);
    });
  }
  has(worker) {
    return this.all.has(worker.id);
  }
  get fd() {
    let fd = this.server?._handle?.fd;
    return typeof fd === "number" ? fd : -1;
  }
  remove(worker, channelGone = !1) {
    if (channelGone) {
      let pending = this.inFlight.get(worker.id);
      if (pending !== void 0) {
        this.inFlight.delete(worker.id);
        let others = this.all.size - (this.all.has(worker.id) ? 1 : 0);
        if (!worker.exitedAfterDisconnect && others > 0)
          this.distribute(0, pending);
        else
          pending.close();
      }
    }
    if (!this.all.delete(worker.id))
      return !1;
    if (this.free.delete(worker.id), this.all.size !== 0)
      return !1;
    for (let pending of this.inFlight.values())
      pending.close();
    this.inFlight.clear();
    while (!isEmpty(this.handles)) {
      let handle = peek(this.handles);
      handle.close(), remove(handle);
    }
    return this.server?.close(), this.server = null, this.handle = null, !0;
  }
  distribute(err, handle) {
    if (err)
      return;
    append(this.handles, handle);
    let [workerEntry] = this.free;
    if (ArrayIsArray(workerEntry)) {
      let { 0: workerId, 1: worker } = workerEntry;
      this.free.delete(workerId), this.handoff(worker);
    }
  }
  handoff(worker) {
    if (!this.all.has(worker.id))
      return;
    for (;; ) {
      let handle = peek(this.handles);
      if (handle === null) {
        this.free.set(worker.id, worker);
        return;
      }
      remove(handle);
      let message = { act: "newconn", key: this.key };
      if (this.inFlight.set(worker.id, handle), sendHelper(worker.process[kHandle], message, handle, (reply) => {
        if (this.inFlight.get(worker.id) !== handle)
          return;
        if (this.inFlight.delete(worker.id), reply.accepted)
          handle.close();
        else
          this.distribute(0, handle);
        this.handoff(worker);
      }) !== null)
        return;
      let { id } = worker;
      if (this.inFlight.delete(id), handle.fd < 0) {
        handle.close();
        continue;
      }
      if (this.distribute(0, handle), this.all.has(id))
        this.free.set(id, worker);
      return;
    }
  }
}
function noop() {}
function makeAcceptedHandle(socket) {
  return {
    get fd() {
      let nativeSocket = socket._handle;
      return socket.destroyed || !nativeSocket ? -1 : nativeSocket.fd;
    },
    close(cb) {
      if (socket.destroy(), typeof cb === "function")
        process.nextTick(cb);
    }
  };
}
module.exports = RoundRobinHandle;
