import type { ClusterWorker } from "internal/cluster/Worker";

const EventEmitter = require("node:events");
const Worker = require("internal/cluster/Worker");
const { kHandle } = require("internal/shared");
const { getInspectPort, isUsingInspector } = require("internal/util/inspector");

const sendHelper = $bindgen("node_cluster_binding.bind.ts", "sendHelperPrimary");
const onInternalMessage: (
  handle: unknown,
  worker: ClusterWorker,
  callback: (this: ClusterWorker, message, handle: unknown) => void,
) => void = $bindgen("node_cluster_binding.bind.ts", "onInternalMessagePrimary");
const validateFd: (fd: number, wantDgram: boolean) => number = $bindgen(
  "node_cluster_binding.bind.ts",
  "clusterValidateFd",
);
const isDgramSocketFd: (fd: number) => boolean = $bindgen("udp_socket.bind.ts", "dgramIsFdAdopted");
const { UV_EEXIST, UV_EINVAL, UV_ENOBUFS } = process.binding("uv");

let child_process: $BunModules["node:child_process"] | undefined;
let RoundRobinHandle: $BunModules["internal/cluster/RoundRobinHandle"] | undefined;
let SharedHandle: $BunModules["internal/cluster/SharedHandle"] | undefined;
type Handle = InstanceType<NonNullable<typeof RoundRobinHandle>> | InstanceType<NonNullable<typeof SharedHandle>>;

const ArrayPrototypeSlice = Array.prototype.slice;
const ObjectValues = Object.values;
const ObjectKeys = Object.keys;

interface ClusterSettings {
  args?: string[];
  exec?: string;
  execArgv?: string[];
  silent?: boolean;
  cwd?: string;
  serialization?: "json" | "advanced";
  windowsHide?: boolean;
  stdio?: unknown[];
  gid?: number;
  uid?: number;
  inspectPort?: number | (() => number) | null;
}

interface PrimaryCluster extends InstanceType<typeof EventEmitter> {
  isWorker: boolean;
  isMaster: boolean;
  isPrimary: boolean;
  Worker: typeof Worker;
  workers: Record<number, ClusterWorker>;
  settings: ClusterSettings;
  SCHED_NONE: number;
  SCHED_RR: number;
  schedulingPolicy: number;
  setupPrimary(options?: ClusterSettings): void;
  setupMaster(options?: ClusterSettings): void;
  fork(env?: Record<string, string | undefined>): ClusterWorker;
  disconnect(cb?: () => void): void;
}

interface DgramShareError extends Error {
  code?: string;
  syscall?: string;
}

const cluster = new EventEmitter() as PrimaryCluster;
const intercom = new EventEmitter();
const SCHED_NONE = 1;
const SCHED_RR = 2;

export default cluster;

const handles = new Map<string, Handle>();
cluster.isWorker = false;
cluster.isMaster = true; // Deprecated alias. Must be same as isPrimary.
cluster.isPrimary = true;
cluster.Worker = Worker;
cluster.workers = {};
cluster.settings = {};
cluster.SCHED_NONE = SCHED_NONE; // Leave it to the operating system.
cluster.SCHED_RR = SCHED_RR; // Primary distributes connections.

let ids = 0;
let initialized = false;

// XXX(bnoordhuis) Fold cluster.schedulingPolicy into cluster.settings?
const schedulingPolicyEnv = process.env.NODE_CLUSTER_SCHED_POLICY;
let schedulingPolicy = 0;
if (schedulingPolicyEnv === "rr") schedulingPolicy = SCHED_RR;
else if (schedulingPolicyEnv === "none") schedulingPolicy = SCHED_NONE;
else schedulingPolicy = SCHED_RR;
cluster.schedulingPolicy = schedulingPolicy;

cluster.setupPrimary = function (options) {
  const settings = {
    args: ArrayPrototypeSlice.$call(process.argv, 2),
    exec: process.argv[1],
    execArgv: process.execArgv,
    silent: false,
    ...cluster.settings,
    ...options,
  };

  cluster.settings = settings;

  if (initialized === true) return process.nextTick(setupSettingsNT, settings);

  initialized = true;
  schedulingPolicy = cluster.schedulingPolicy; // Freeze policy.
  if (!(schedulingPolicy === SCHED_NONE || schedulingPolicy === SCHED_RR))
    throw new Error(`Bad cluster.schedulingPolicy: ${schedulingPolicy}`);

  process.nextTick(setupSettingsNT, settings);

  process.on("internalMessage", message => {
    if (message.cmd !== "NODE_DEBUG_ENABLED") return;

    for (const worker of Object.values<any>(cluster.workers)) {
      if (worker.state === "online" || worker.state === "listening") {
        (process as any)._debugProcess(worker.process.pid);
      } else {
        worker.once("online", function (this: any) {
          (process as any)._debugProcess(this.process.pid);
        });
      }
    }
  });
};

// Deprecated alias must be same as setupPrimary
cluster.setupMaster = cluster.setupPrimary;

function setupSettingsNT(settings) {
  cluster.emit("setup", settings);
}

function createWorkerProcess(id: number, env: Record<string, string | undefined> | undefined) {
  const workerEnv = { ...process.env, ...env, NODE_UNIQUE_ID: `${id}` };
  const execArgv = [...cluster.settings.execArgv!];

  if (cluster.settings.inspectPort === null) {
    throw $ERR_SOCKET_BAD_PORT("Port should be >= 0 and < 65536. Received null.");
  }
  if (isUsingInspector(cluster.settings.execArgv)) {
    execArgv.push(`--inspect-port=${getInspectPort(cluster.settings.inspectPort)}`);
  }

  child_process ??= require("node:child_process");
  return child_process.fork(cluster.settings.exec, cluster.settings.args, {
    cwd: cluster.settings.cwd,
    env: workerEnv,
    serialization: cluster.settings.serialization,
    silent: cluster.settings.silent,
    windowsHide: cluster.settings.windowsHide,
    execArgv: execArgv,
    stdio: cluster.settings.stdio,
    gid: cluster.settings.gid,
    uid: cluster.settings.uid,
  });
}

function removeWorker(worker: ClusterWorker) {
  if (!worker) throw new Error("ERR_INTERNAL_ASSERTION");
  delete cluster.workers[worker.id];

  if (ObjectKeys(cluster.workers).length === 0) {
    if (!(handles.size === 0)) throw new Error("Resource leak detected.");
    intercom.emit("disconnect");
  }
}

// channelGone: the channel is closed, so nothing the worker still holds can be acked (a primary disconnect() keeps it up until the acks arrive).
function removeHandlesForWorker(worker: ClusterWorker, channelGone: boolean) {
  if (!worker) throw new Error("ERR_INTERNAL_ASSERTION");

  handles.forEach((handle, key) => {
    if (handle.remove(worker, channelGone)) handles.delete(key);
  });
}

cluster.fork = function (env) {
  cluster.setupPrimary();
  const id = ++ids;
  const workerProcess = createWorkerProcess(id, env);
  const worker: ClusterWorker = new Worker({
    id: id,
    process: workerProcess,
  });

  worker.on("message", function (this: ClusterWorker, message: unknown, handle: unknown) {
    cluster.emit("message", this, message, handle);
  });

  // FIXME: throwing an error in this function does not get caught
  // at least in the cases where #handle has become null
  // may be always; don't have time to investigate right now
  worker.process.once("exit", (exitCode: unknown, signalCode: unknown) => {
    /*
     * Remove the worker from the workers list only
     * if it has disconnected, otherwise we might
     * still want to access it.
     */
    if (!worker.isConnected()) {
      removeHandlesForWorker(worker, true);
      removeWorker(worker);
    }

    worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect;
    worker.state = "dead";
    worker.emit("exit", exitCode, signalCode);
    cluster.emit("exit", worker, exitCode, signalCode);
  });

  worker.process.once("disconnect", () => {
    worker.process.channel = null;
    /*
     * Now is a good time to remove the handles
     * associated with this worker because it is
     * not connected to the primary anymore.
     */
    removeHandlesForWorker(worker, true);

    /*
     * Remove the worker from the workers list only
     * if its process has exited. Otherwise, we might
     * still want to access it.
     */
    if (worker.isDead()) removeWorker(worker);

    worker.exitedAfterDisconnect = !!worker.exitedAfterDisconnect;
    worker.state = "disconnected";
    worker.emit("disconnect");
    cluster.emit("disconnect", worker);
  });

  onInternalMessage(worker.process[kHandle], worker, onmessage);
  process.nextTick(emitForkNT, worker);
  cluster.workers[worker.id] = worker;
  return worker;
};

function emitForkNT(worker: ClusterWorker) {
  cluster.emit("fork", worker);
}

cluster.disconnect = function (cb) {
  const workers = ObjectKeys(cluster.workers);

  if (workers.length === 0) {
    process.nextTick(() => intercom.emit("disconnect"));
  } else {
    for (const worker of ObjectValues(cluster.workers)) {
      if (worker.isConnected()) {
        worker.disconnect();
      }
    }
  }

  if (typeof cb === "function") intercom.once("disconnect", cb);
};

const methodMessageMapping = {
  __proto__: null,
  close,
  exitedAfterDisconnect,
  listening,
  online,
  queryServer,
  sync,
};

function onmessage(this: ClusterWorker, message, _handle: unknown) {
  const worker = this;

  // child.ts only writes strings, numbers, booleans and null outside `data`. Drop anything else, so that no coercion of a field can throw.
  for (const name of ObjectKeys(message)) {
    const value = message[name];
    const type = typeof value;
    if (name !== "data" && value !== null && type !== "string" && type !== "number" && type !== "boolean") {
      message[name] = undefined;
    }
  }

  methodMessageMapping[message.act]?.(worker, message);
}

function online(worker: ClusterWorker) {
  worker.state = "online";
  worker.emit("online");
  cluster.emit("online", worker);
}

function exitedAfterDisconnect(worker: ClusterWorker, message) {
  worker.exitedAfterDisconnect = true;
  send(worker, { ack: message.seq });
}

function sync(worker: ClusterWorker, message) {
  send(worker, { ack: message.seq });
}

// A handle closes its fd when its last worker is removed, so a second handle for the same fd
// would close it while the first handle still uses it.
function isFdInUse(fd: number, isUdp: boolean) {
  // SharedHandle rejects a number that isn't a valid fd.
  if ((fd | 0) !== fd) return false;
  if (isUdp && isDgramSocketFd(fd)) return true;
  let inUse = false;
  handles.forEach(handle => {
    if (handle.fd === fd) inUse = true;
  });
  return inUse;
}

function queryServer(worker: ClusterWorker, message) {
  // Stop processing if worker already disconnecting
  if (worker.exitedAfterDisconnect) return;

  RoundRobinHandle ??= require("internal/cluster/RoundRobinHandle");
  SharedHandle ??= require("internal/cluster/SharedHandle");

  // Port 0 of an http worker is a port of its own, as when http workers bound theirs without asking.
  const key =
    `${message.address}:${message.port}:${message.addressType}:${message.fd}` +
    (message.port === 0 ? `:${message.index}:${message.isHttp === true}` : "");
  const cachedHandle = handles.get(key);
  let handle: Handle | undefined;
  if (cachedHandle && !cachedHandle.has(worker)) handle = cachedHandle;

  const kSharedOnlyHint =
    "http, https and TLS cluster workers cannot share the same address:port with a net worker under SCHED_RR " +
    "(their accept is native and cannot adopt round-robin connection fds)";
  if (handle !== undefined && message.sharedOnly === true && handle instanceof RoundRobinHandle) {
    send(worker, { errno: UV_EINVAL, key, ack: message.seq, data: handle.data, bunHint: kSharedOnlyHint }, null);
    return;
  }
  if (
    schedulingPolicy === SCHED_RR &&
    handle !== undefined &&
    message.sharedOnly !== true &&
    handle instanceof SharedHandle &&
    handle.sharedOnly &&
    message.addressType !== "udp4" &&
    message.addressType !== "udp6"
  ) {
    send(worker, { errno: UV_EINVAL, key, ack: message.seq, data: handle.data, bunHint: kSharedOnlyHint }, null);
    return;
  }

  if (handle === undefined) {
    let address = message.address;

    // Find shortest path for unix sockets because of the ~100 byte limit. An abstract name (leading NUL) isn't a path.
    if (
      message.port < 0 &&
      typeof address === "string" &&
      process.platform !== "win32" &&
      address.charCodeAt(0) !== 0
    ) {
      address = require("node:path").relative(process.cwd(), address);

      if (message.address.length < address.length) address = message.address;
    }

    // UDP is exempt from round-robin connection balancing for what should
    // be obvious reasons: it's connectionless. There is nothing to send to
    // the workers except raw datagrams and that's pointless.
    if (process.platform === "win32" && (message.addressType === "udp4" || message.addressType === "udp6")) {
      const error: DgramShareError = new Error(`write ENOTSUP - cannot share a dgram socket with a worker on Windows`);
      error.code = "ENOTSUP";
      error.syscall = "write";
      worker.emit("error", error);
      return;
    }
    const fd = message.fd;
    if (typeof fd === "number" && fd >= 0) {
      const isUdp = message.addressType === "udp4" || message.addressType === "udp6";
      const invalid = validateFd(fd, isUdp);
      if (invalid === UV_EEXIST || isFdInUse(fd, isUdp)) {
        // Like node, report a wrong fd type before reporting that the fd is in use.
        const errno = invalid || UV_EEXIST;
        send(worker, { errno, key, ack: message.seq, data: cachedHandle ? cachedHandle.data : message.data }, null);
        return;
      }
    }
    if (
      schedulingPolicy !== SCHED_RR ||
      message.sharedOnly === true ||
      message.addressType === "udp4" ||
      message.addressType === "udp6"
    ) {
      handle = new SharedHandle(key, address, message);
    } else {
      handle = new RoundRobinHandle(key, address, message);
    }

    if (!cachedHandle) handles.set(key, handle);
  }

  if (!handle.data) handle.data = message.data;

  // Set custom server data
  handle.add(worker, (errno, reply, serverHandle) => {
    const data = handles.get(key)?.data;

    if (errno && !cachedHandle) handles.delete(key);

    const sent = send(
      worker,
      {
        errno,
        key,
        ack: message.seq,
        data,
        ...reply,
      },
      serverHandle,
    );
    if (sent === null && serverHandle !== null && serverHandle !== undefined) {
      send(worker, { errno: UV_ENOBUFS, key, ack: message.seq, data }, null);
      // The worker never got the handle, so it will never send act:close for it.
      if (handle.remove(worker) && handles.get(key) === handle) handles.delete(key);
    }
    if (cachedHandle && handle !== cachedHandle && !errno) handle.remove(worker);
  });
}

function listening(worker: ClusterWorker, message) {
  const info = {
    addressType: message.addressType,
    address: message.address,
    port: message.port,
    fd: message.fd,
  };

  worker.state = "listening";
  worker.emit("listening", info);
  cluster.emit("listening", worker, info);
}

// Server in worker is closing, remove from list. The handle may have been
// removed by a prior call to removeHandlesForWorker() so guard against that.
function close(worker: ClusterWorker, message) {
  const key = message.key;
  const handle = handles.get(key);

  if (handle && handle.remove(worker)) handles.delete(key);
}

function send(worker: ClusterWorker, message: object, handle?: object | null, cb?: (reply) => void) {
  return sendHelper(worker.process[kHandle], { cmd: "NODE_CLUSTER", ...message }, handle, cb);
}

// Extend generic Worker with methods specific to the primary process.
Worker.prototype.disconnect = function (this: ClusterWorker) {
  this.exitedAfterDisconnect = true;
  send(this, { act: "disconnect" });
  removeHandlesForWorker(this, false);
  removeWorker(this);
  return this;
};

Worker.prototype.destroy = function (this: ClusterWorker, signo?: string) {
  const proc = this.process;
  const signal = signo || "SIGTERM";

  proc.kill(signal);
};
