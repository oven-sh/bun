// From Bun's src/js/internal/cluster/child by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var EventEmitter = require("events"), Worker = require("internal/bun/cluster/Worker"), path = require("path"), { kClusterOwner: owner_symbol, kInternalSendOptions } = require("internal/bun/shared"), onInternalMessage = $natives.onInternalMessageChild, closeRawHandle = $natives.clusterCloseHandle, FunctionPrototype = Function.prototype, ArrayPrototypeJoin = Array.prototype.join, ObjectAssign = Object.assign, cluster = new EventEmitter, handles = /* @__PURE__ */ new Map, indexes = /* @__PURE__ */ new Map, noop = FunctionPrototype;
var seq = 0, lastClose = -1, lastAck = -1, callbacks = /* @__PURE__ */ new Map;
function makeConnectionHandle(fd) {
  let closed = !1;
  return {
    fd,
    close(cb) {
      if (!closed)
        closed = !0, closeRawHandle(fd);
      if (typeof cb === "function")
        process.nextTick(cb);
    }
  };
}
var in_default = cluster;
cluster.isWorker = !0;
cluster.isMaster = !1;
cluster.isPrimary = !1;
cluster.worker = null;
cluster.Worker = Worker;
cluster._setupWorker = function() {
  let worker = new Worker({
    id: +process.env.NODE_UNIQUE_ID | 0,
    process,
    state: "online"
  });
  cluster.worker = worker, $natives.channelIgnoreOneDisconnectEventListener(), process.once("disconnect", () => {
    if (process.channel = null, worker.emit("disconnect"), !worker.exitedAfterDisconnect)
      process.exit(0);
  }), onInternalMessage(worker, onmessage), send({ act: "online" });
  function onmessage(message, handle) {
    let ack = message.ack;
    if (ack !== void 0) {
      if (ack > lastAck)
        lastAck = ack;
      let callback = callbacks.get(ack);
      if (callback !== void 0) {
        callbacks.delete(ack), callback.call(this, message, handle);
        return;
      }
    }
    if (message.act === "newconn" && typeof handle === "number" && handle >= 0)
      handle = makeConnectionHandle(handle);
    try {
      process.emit("internalMessage", message, handle);
    } catch (e) {
      process.nextTick(() => {
        throw e;
      });
    }
    if (message.act === "newconn")
      onconnection(message, handle);
    else if (message.act === "disconnect")
      worker._disconnect(!0);
  }
};
cluster._getServer = function(obj, options, cb) {
  let address = options.address;
  if (options.port < 0 && typeof address === "string" && !0 && address.charCodeAt(0) !== 0)
    address = path.resolve(address);
  let indexesKey = ArrayPrototypeJoin.call([address, options.port, options.addressType, options.fd], ":"), indexSet = indexes.get(indexesKey);
  if (indexSet === void 0)
    indexSet = { nextIndex: 0, set: /* @__PURE__ */ new Set }, indexes.set(indexesKey, indexSet);
  let index = indexSet.nextIndex++;
  indexSet.set.add(index);
  let message = {
    act: "queryServer",
    index,
    data: null,
    ...options
  };
  if (message.address = address, obj._getServerData)
    message.data = obj._getServerData();
  send(message, (reply, handle) => {
    if (typeof obj._setServerData === "function")
      obj._setServerData(reply.data);
    if (cluster.worker.exitedAfterDisconnect)
      cb = closeUnwantedHandle;
    if (typeof handle === "number" && handle >= 0)
      handle = makeSharedHandle(handle);
    if (handle)
      shared(reply, { handle, indexesKey, index }, cb);
    else
      rr(reply, { indexesKey, index }, cb);
  }), obj.once("listening", () => {
    if (!indexes.has(indexesKey))
      return;
    cluster.worker.state = "listening";
    let address = obj.address();
    message.act = "listening", message.port = address && address.port || options.port, send(message);
  });
};
function closeUnwantedHandle(_errno, handle) {
  handle?.close();
}
cluster._trackServer = function(server, bind) {
  function track() {
    let handle = { [owner_symbol]: server, close: () => void handles.delete(handle) };
    return handles.set(handle, handle), handle;
  }
  if (lastClose > lastAck && process.connected)
    send({ act: "sync" }, () => bind(track));
  else
    bind(track);
};
function removeIndexesKey(indexesKey, index) {
  let indexSet = indexes.get(indexesKey);
  if (!indexSet)
    return;
  if (indexSet.set.delete(index), indexSet.set.size === 0)
    indexes.delete(indexesKey);
}
function makeSharedHandle(fd) {
  let fdOpen = !0, handle = {
    sharedFd: fd,
    adopted: !1,
    close(cb) {
      if (fdOpen && !handle.adopted)
        fdOpen = !1, closeRawHandle(fd);
      if (typeof cb === "function")
        process.nextTick(cb);
    }
  };
  return handle;
}
function shared(message, { handle, indexesKey, index }, cb) {
  let key = message.key, close = handle.close, released = !1;
  handle.close = function() {
    if (!released)
      released = !0, sendClose(key), handles.delete(key), removeIndexesKey(indexesKey, index);
    return close.apply(handle, arguments);
  }, handles.set(key, handle), cb(message.errno, handle, message);
}
function rr(message, { indexesKey, index }, cb) {
  let errno = message.errno;
  if (errno)
    return cb(errno, null, message);
  let key = message.key, fakeHandle = null;
  function ref() {
    if (!fakeHandle)
      fakeHandle = setInterval(noop, 2147483647);
  }
  function unref() {
    if (fakeHandle)
      clearInterval(fakeHandle), fakeHandle = null;
  }
  function listen(_backlog) {
    return 0;
  }
  function close() {
    if (key === void 0)
      return;
    unref(), sendClose(key), handles.delete(key), removeIndexesKey(indexesKey, index), key = void 0;
  }
  function getsockname(out) {
    if (key)
      ObjectAssign(out, message.sockname);
    return 0;
  }
  let handle = { close, listen, ref, unref };
  if (handle.ref(), message.sockname)
    handle.getsockname = getsockname;
  handles.set(key, handle), cb(0, handle, message);
}
function onconnection(message, handle) {
  let key = message.key, server = handles.get(key), accepted = server !== void 0;
  if (accepted && server[owner_symbol]) {
    let self = server[owner_symbol];
    if (self.maxConnections != null && self._connections >= self.maxConnections && !self.dropMaxConnection)
      accepted = !1;
  }
  if (send({ ack: message.seq, accepted }), accepted)
    server.onconnection(0, handle);
  else
    handle.close();
}
function send(message, cb) {
  if (!process.connected)
    return !1;
  let wire = { __proto__: null, cmd: "NODE_CLUSTER", ...message, seq };
  if (typeof cb === "function")
    callbacks.set(seq, cb);
  return seq += 1, process.send(wire, void 0, kInternalSendOptions);
}
function sendClose(key) {
  lastClose = seq, send({ act: "close", key });
}
Worker.prototype.disconnect = function() {
  if (this.state !== "disconnecting" && this.state !== "destroying")
    this.state = "disconnecting", this._disconnect();
  return this;
};
Worker.prototype._disconnect = function(primaryInitiated) {
  this.exitedAfterDisconnect = !0;
  let waitingCount = 1;
  function checkWaitingCount() {
    if (waitingCount--, waitingCount === 0)
      if (primaryInitiated) {
        if (process.connected)
          process.disconnect();
      } else
        send({ act: "exitedAfterDisconnect" }, () => {
          if (process.connected)
            process.disconnect();
        });
  }
  handles.forEach((handle) => {
    if (waitingCount++, handle[owner_symbol])
      handle[owner_symbol].close(checkWaitingCount);
    else
      handle.close(checkWaitingCount);
  }), handles.clear(), checkWaitingCount();
};
Worker.prototype.destroy = function() {
  if (this.state === "destroying")
    return;
  if (this.exitedAfterDisconnect = !0, !this.isConnected())
    process.exit(0);
  else
    this.state = "destroying", send({ act: "exitedAfterDisconnect" }, () => process.disconnect()), process.once("disconnect", () => process.exit(0));
};
module.exports = in_default;
