// From Bun's src/js/internal/cluster/primary by tools/port-node.ts
"use strict";
const { $natives } = require("internal/node-natives");
var EventEmitter = require("events"), Worker = require("internal/bun/cluster/Worker"), { kHandle } = require("internal/bun/shared"), sendHelper = $natives.sendHelperPrimary, onInternalMessage = $natives.onInternalMessagePrimary, validateFd = $natives.clusterValidateFd, isDgramSocketFd = $natives.dgramIsFdAdopted, { UV_EEXIST, UV_EINVAL, UV_ENOBUFS } = process.binding("uv"), child_process, RoundRobinHandle, SharedHandle, ArrayPrototypeSlice = Array.prototype.slice, { values: ObjectValues, keys: ObjectKeys } = Object, cluster = new EventEmitter, intercom = new EventEmitter;
var in_default = cluster, handles = /* @__PURE__ */ new Map;
cluster.isWorker = !1;
cluster.isMaster = !0;
cluster.isPrimary = !0;
cluster.Worker = Worker;
cluster.workers = {};
cluster.settings = {};
cluster.SCHED_NONE = 1;
cluster.SCHED_RR = 2;
var ids = 0, initialized = !1, schedulingPolicyEnv = process.env.NODE_CLUSTER_SCHED_POLICY, schedulingPolicy = 0;
if (schedulingPolicyEnv === "rr")
  schedulingPolicy = 2;
else if (schedulingPolicyEnv === "none")
  schedulingPolicy = 1;
else
  schedulingPolicy = 2;
cluster.schedulingPolicy = schedulingPolicy;
cluster.setupPrimary = function(options) {
  let settings = {
    args: ArrayPrototypeSlice.call(process.argv, 2),
    exec: process.argv[1],
    execArgv: process.execArgv,
    silent: !1,
    ...cluster.settings,
    ...options
  };
  if (cluster.settings = settings, initialized === !0)
    return process.nextTick(setupSettingsNT, settings);
  if (initialized = !0, schedulingPolicy = cluster.schedulingPolicy, !(schedulingPolicy === 1 || schedulingPolicy === 2))
    throw Error(`Bad cluster.schedulingPolicy: ${schedulingPolicy}`);
  process.nextTick(setupSettingsNT, settings);
};
cluster.setupMaster = cluster.setupPrimary;
function setupSettingsNT(settings) {
  cluster.emit("setup", settings);
}
function createWorkerProcess(id, env) {
  let workerEnv = { ...process.env, ...env, NODE_UNIQUE_ID: `${id}` }, execArgv = [...cluster.settings.execArgv];
  return child_process ??= require("child_process"), child_process.fork(cluster.settings.exec, cluster.settings.args, {
    cwd: cluster.settings.cwd,
    env: workerEnv,
    serialization: cluster.settings.serialization,
    silent: cluster.settings.silent,
    windowsHide: cluster.settings.windowsHide,
    execArgv,
    stdio: cluster.settings.stdio,
    gid: cluster.settings.gid,
    uid: cluster.settings.uid
  });
}
function removeWorker(worker) {
  if (!worker)
    throw Error("ERR_INTERNAL_ASSERTION");
  if (delete cluster.workers[worker.id], ObjectKeys(cluster.workers).length === 0) {
    if (handles.size !== 0)
      throw Error("Resource leak detected.");
    intercom.emit("disconnect");
  }
}
function removeHandlesForWorker(worker, channelGone) {
  if (!worker)
    throw Error("ERR_INTERNAL_ASSERTION");
  handles.forEach((handle, key) => {
    if (handle.remove(worker, channelGone))
      handles.delete(key);
  });
}
cluster.fork = function(env) {
  cluster.setupPrimary();
  let id = ++ids, workerProcess = createWorkerProcess(id, env), worker = new Worker({
    id,
    process: workerProcess
  });
  return worker.on("message", function(message, handle) {
    cluster.emit("message", this, message, handle);
  }), worker.process.once("exit", (exitCode, signalCode) => {
    if (!worker.isConnected())
      removeHandlesForWorker(worker, !0), removeWorker(worker);
    worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect, worker.state = "dead", worker.emit("exit", exitCode, signalCode), cluster.emit("exit", worker, exitCode, signalCode);
  }), worker.process.once("disconnect", () => {
    if (worker.process.channel = null, removeHandlesForWorker(worker, !0), worker.isDead())
      removeWorker(worker);
    worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect, worker.state = "disconnected", worker.emit("disconnect"), cluster.emit("disconnect", worker);
  }), onInternalMessage(worker.process[kHandle], worker, onmessage), process.nextTick(emitForkNT, worker), cluster.workers[worker.id] = worker, worker;
};
function emitForkNT(worker) {
  cluster.emit("fork", worker);
}
cluster.disconnect = function(cb) {
  if (ObjectKeys(cluster.workers).length === 0)
    process.nextTick(() => intercom.emit("disconnect"));
  else
    for (let worker of ObjectValues(cluster.workers))
      if (worker.isConnected())
        worker.disconnect();
  if (typeof cb === "function")
    intercom.once("disconnect", cb);
};
var methodMessageMapping = {
  __proto__: null,
  close,
  exitedAfterDisconnect,
  listening,
  online,
  queryServer,
  sync
};
function onmessage(message, _handle) {
  let worker = this;
  for (let name of ObjectKeys(message)) {
    let value = message[name], type = typeof value;
    if (name !== "data" && value !== null && type !== "string" && type !== "number" && type !== "boolean")
      message[name] = void 0;
  }
  methodMessageMapping[message.act]?.(worker, message);
}
function online(worker) {
  worker.state = "online", worker.emit("online"), cluster.emit("online", worker);
}
function exitedAfterDisconnect(worker, message) {
  worker.exitedAfterDisconnect = !0, send(worker, { ack: message.seq });
}
function sync(worker, message) {
  send(worker, { ack: message.seq });
}
function isFdInUse(fd, isUdp) {
  if ((fd | 0) !== fd)
    return !1;
  if (isUdp && isDgramSocketFd(fd))
    return !0;
  let inUse = !1;
  return handles.forEach((handle) => {
    if (handle.fd === fd)
      inUse = !0;
  }), inUse;
}
function queryServer(worker, message) {
  if (worker.exitedAfterDisconnect)
    return;
  RoundRobinHandle ??= require("internal/bun/cluster/RoundRobinHandle"), SharedHandle ??= require("internal/bun/cluster/SharedHandle");
  let key = `${message.address}:${message.port}:${message.addressType}:${message.fd}` + (message.port === 0 ? `:${message.index}:${message.isHttp === !0}` : ""), cachedHandle = handles.get(key), handle;
  if (cachedHandle && !cachedHandle.has(worker))
    handle = cachedHandle;
  let kSharedOnlyHint = "http, https and TLS cluster workers cannot share the same address:port with a net worker under SCHED_RR (their accept is native and cannot adopt round-robin connection fds)";
  if (handle !== void 0 && message.sharedOnly === !0 && handle instanceof RoundRobinHandle) {
    send(worker, { errno: UV_EINVAL, key, ack: message.seq, data: handle.data, bunHint: kSharedOnlyHint }, null);
    return;
  }
  if (schedulingPolicy === 2 && handle !== void 0 && message.sharedOnly !== !0 && handle instanceof SharedHandle && handle.sharedOnly && message.addressType !== "udp4" && message.addressType !== "udp6") {
    send(worker, { errno: UV_EINVAL, key, ack: message.seq, data: handle.data, bunHint: kSharedOnlyHint }, null);
    return;
  }
  if (handle === void 0) {
    let address = message.address;
    if (message.port < 0 && typeof address === "string" && !0 && address.charCodeAt(0) !== 0) {
      if (address = require("path").relative(process.cwd(), address), message.address.length < address.length)
        address = message.address;
    }
    let fd = message.fd;
    if (typeof fd === "number" && fd >= 0) {
      let isUdp = message.addressType === "udp4" || message.addressType === "udp6", invalid = validateFd(fd, isUdp);
      if (invalid === UV_EEXIST || isFdInUse(fd, isUdp)) {
        send(worker, { errno: invalid || UV_EEXIST, key, ack: message.seq, data: cachedHandle ? cachedHandle.data : message.data }, null);
        return;
      }
    }
    if (schedulingPolicy !== 2 || message.sharedOnly === !0 || message.addressType === "udp4" || message.addressType === "udp6")
      handle = new SharedHandle(key, address, message);
    else
      handle = new RoundRobinHandle(key, address, message);
    if (!cachedHandle)
      handles.set(key, handle);
  }
  if (!handle.data)
    handle.data = message.data;
  handle.add(worker, (errno, reply, serverHandle) => {
    let data = handles.get(key)?.data;
    if (errno && !cachedHandle)
      handles.delete(key);
    if (send(worker, {
      errno,
      key,
      ack: message.seq,
      data,
      ...reply
    }, serverHandle) === null && serverHandle !== null && serverHandle !== void 0) {
      if (send(worker, { errno: UV_ENOBUFS, key, ack: message.seq, data }, null), handle.remove(worker) && handles.get(key) === handle)
        handles.delete(key);
    }
    if (cachedHandle && handle !== cachedHandle && !errno)
      handle.remove(worker);
  });
}
function listening(worker, message) {
  let info = {
    addressType: message.addressType,
    address: message.address,
    port: message.port,
    fd: message.fd
  };
  worker.state = "listening", worker.emit("listening", info), cluster.emit("listening", worker, info);
}
function close(worker, message) {
  let key = message.key, handle = handles.get(key);
  if (handle && handle.remove(worker))
    handles.delete(key);
}
function send(worker, message, handle, cb) {
  return sendHelper(worker.process[kHandle], message, handle, cb);
}
Worker.prototype.disconnect = function() {
  return this.exitedAfterDisconnect = !0, send(this, { act: "disconnect" }), removeHandlesForWorker(this, !1), removeWorker(this), this;
};
Worker.prototype.destroy = function(signo) {
  let proc = this.process, signal = signo || "SIGTERM";
  proc.kill(signal);
};
module.exports = in_default;
