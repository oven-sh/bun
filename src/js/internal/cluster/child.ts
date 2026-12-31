import type { ClusterWorker } from "internal/cluster/Worker";

const EventEmitter = require("node:events");
const Worker = require("internal/cluster/Worker");
const path = require("node:path");
const { kClusterOwner: owner_symbol, kInternalSendOptions } = require("internal/shared");

const onInternalMessage: (
  worker: ClusterWorker,
  callback: (this: ClusterWorker, message, handle: unknown) => void,
) => void = $bindgen("node_cluster_binding.bind.ts", "onInternalMessageChild");
const closeRawHandle: (fd: number) => void = $bindgen("node_cluster_binding.bind.ts", "clusterCloseHandle");

const FunctionPrototype = Function.prototype;
const ArrayPrototypeJoin = Array.prototype.join;
const ObjectAssign = Object.assign;

interface ChildCluster extends InstanceType<typeof EventEmitter> {
  isWorker: boolean;
  isMaster: boolean;
  isPrimary: boolean;
  worker: ClusterWorker | null;
  Worker: typeof Worker;
  _setupWorker(): void;
  _getServer(obj: ListeningObject, options, cb: GetServerCallback): void;
  _trackServer(server, bind: (track: () => TrackedServerHandle) => void): void;
}

/** A `net.Server` or a `dgram.Socket`. */
interface ListeningObject extends $Node.EventEmitter {
  address(): { port?: number } | string | null;
  _getServerData?(): unknown;
  _setServerData?(data: unknown): void;
}

type ConnectionHandle = ReturnType<typeof makeConnectionHandle>;
type SharedHandle = ReturnType<typeof makeSharedHandle>;
/** `handle`: a SharedHandle, a RoundRobinFauxHandle, or null with an error. `node:dgram` only ever gets the first. */
type GetServerCallback = (errno: number, handle, reply) => void;
type ReplyCallback = (this: ClusterWorker | undefined, message, handle: number | null | undefined) => void;
/** The object that listens on a handle, which it stores under `kClusterOwner`. */
interface HandleOwner {
  maxConnections?: number | null;
  _connections: number;
  dropMaxConnection?: boolean;
  close(callback?: () => void): unknown;
}

interface RoundRobinFauxHandle {
  close(callback?: () => void): void;
  listen(backlog: number): number;
  ref(): void;
  unref(): void;
  getsockname?(out: object): number;
  /** `node:net` sets it. */
  onconnection?(err: number, handle: ConnectionHandle): void;
}

/** Stands in `handles`, as its own key, for a server that bound its own socket. */
interface TrackedServerHandle {
  [owner_symbol]: Pick<HandleOwner, "close">;
  close(): void;
}

const cluster = new EventEmitter() as ChildCluster;
const handles = new Map<string | TrackedServerHandle, SharedHandle | RoundRobinFauxHandle | TrackedServerHandle>();
const indexes = new Map<string, { nextIndex: number; set: Set<number> }>();
const noop = FunctionPrototype as () => void;
const TIMEOUT_MAX = 2 ** 31 - 1;
const kNoFailure = 0;
let seq = 0;
let lastClose = -1;
let lastAck = -1;
const callbacks = new Map<number, ReplyCallback>();

function makeConnectionHandle(fd: number) {
  let closed = false;
  return {
    fd,
    close(cb?: () => void) {
      if (!closed) {
        closed = true;
        closeRawHandle(fd);
      }
      if (typeof cb === "function") process.nextTick(cb);
    },
  };
}

export default cluster;

cluster.isWorker = true;
cluster.isMaster = false; // Deprecated alias. Must be same as isPrimary.
cluster.isPrimary = false;
cluster.worker = null;
cluster.Worker = Worker;

cluster._setupWorker = function () {
  const worker: ClusterWorker = new Worker({
    id: +process.env.NODE_UNIQUE_ID! | 0,
    process: process,
    state: "online",
  });

  cluster.worker = worker;

  // make sure the process.once("disconnect") doesn't count as a ref
  // before calling, check if the channel is refd. if it isn't, then unref it after calling process.once();
  ($bindgen("node_cluster_binding.bind.ts", "channelIgnoreOneDisconnectEventListener") as () => void)();
  process.once("disconnect", () => {
    (process as { channel: unknown }).channel = null;
    worker.emit("disconnect");

    if (!worker.exitedAfterDisconnect) {
      // Unexpected disconnect, primary exited, or some such nastiness, so
      // worker exits immediately.
      process.exit(kNoFailure);
    }
  });

  onInternalMessage(worker, onmessage);
  send({ act: "online" });

  function onmessage(this: ClusterWorker, message, handle) {
    const ack = message.ack;
    if (ack !== undefined) {
      if (ack > lastAck) lastAck = ack;
      const callback = callbacks.$get(ack);
      if (callback !== undefined) {
        callbacks.$delete(ack);
        callback.$call(this, message, handle);
        return;
      }
    }
    if (message.act === "newconn" && typeof handle === "number" && handle >= 0) {
      handle = makeConnectionHandle(handle);
    }
    try {
      process.emit("internalMessage", message, handle);
    } catch (e) {
      process.nextTick(() => {
        throw e;
      });
    }
    if (message.act === "newconn") {
      onconnection(message, handle);
    } else if (message.act === "disconnect") {
      worker._disconnect!(true);
    }
  }
};

// `obj` is a net#Server or a dgram#Socket object.
cluster._getServer = function (obj, options, cb) {
  if (USES_THREADS) require("internal/threads").checkNotSpawned("A port that the cluster shares");
  let address = options.address;

  // Resolve unix socket paths to absolute paths. An abstract name (leading NUL) isn't a path.
  if (options.port < 0 && typeof address === "string" && process.platform !== "win32" && address.charCodeAt(0) !== 0) {
    address = path.resolve(address);
  }

  const indexesKey = ArrayPrototypeJoin.$call([address, options.port, options.addressType, options.fd], ":");

  let indexSet = indexes.get(indexesKey);

  if (indexSet === undefined) {
    indexSet = { nextIndex: 0, set: new Set() };
    indexes.set(indexesKey, indexSet);
  }
  const index = indexSet.nextIndex++;
  indexSet.set.add(index);

  const message = {
    act: "queryServer",
    index,
    data: null,
    ...options,
  };

  message.address = address;

  // Set custom data on handle (i.e. tls tickets key)
  if (obj._getServerData) message.data = obj._getServerData();

  // https://github.com/nodejs/node/blob/v26.3.0/lib/internal/cluster/child.js#L105-L115
  send(message, (reply, handle: number | SharedHandle | null | undefined) => {
    if (typeof obj._setServerData === "function") obj._setServerData(reply.data);

    // disconnect() has closed the handles it knew of, and nothing would close this one.
    if (cluster.worker!.exitedAfterDisconnect) cb = closeUnwantedHandle;

    if (typeof handle === "number" && handle >= 0) {
      handle = makeSharedHandle(handle);
    }

    if (handle) {
      // Shared listen socket
      shared(reply, { handle: handle as SharedHandle, indexesKey, index }, cb);
    } else {
      // Round-robin.
      rr(reply, { indexesKey, index }, cb);
    }
  });

  obj.once("listening", () => {
    // short-lived sockets might have been closed
    if (!indexes.has(indexesKey)) {
      return;
    }
    cluster.worker!.state = "listening";
    const address = obj.address();
    message.act = "listening";
    message.port = (address && (address as { port?: number }).port) || options.port;
    send(message);
  });
};

function closeUnwantedHandle(_errno: unknown, handle?: { close(): void } | null) {
  handle?.close();
}

// For a server that binds its own socket. `track` makes worker.disconnect() close it too.
cluster._trackServer = function (server, bind) {
  if (USES_THREADS) require("internal/threads").checkNotSpawned("A port that the cluster shares");
  function track() {
    const handle = { [owner_symbol]: server, close: () => void handles.delete(handle) };
    handles.set(handle, handle);
    return handle;
  }
  // The primary holds the address of a handle until it has read the handle's 'close'.
  if (lastClose > lastAck && process.connected) send({ act: "sync" }, () => bind(track));
  else bind(track);
};

function removeIndexesKey(indexesKey: string, index: number) {
  const indexSet = indexes.get(indexesKey);
  if (!indexSet) {
    return;
  }

  indexSet.set.delete(index);
  if (indexSet.set.size === 0) {
    indexes.delete(indexesKey);
  }
}

function makeSharedHandle(fd: number) {
  let fdOpen = true;
  const handle = {
    sharedFd: fd,
    adopted: false,
    close(cb?: () => void) {
      // A close() that ran while `adopted` was set leaves the fd to the adopter; a later release (adopted cleared) still closes it.
      if (fdOpen && !handle.adopted) {
        fdOpen = false;
        closeRawHandle(fd);
      }
      if (typeof cb === "function") process.nextTick(cb);
    },
  };
  return handle;
}

// Shared listen socket.
function shared(
  message,
  { handle, indexesKey, index }: { handle: SharedHandle; indexesKey: string; index: number },
  cb: GetServerCallback,
) {
  const key = message.key;
  // Monkey-patch the close() method so we can keep track of when it's
  // closed. Avoids resource leaks when the handle is short-lived.
  const close = handle.close;
  let released = false;

  handle.close = function () {
    if (!released) {
      released = true;
      sendClose(key);
      handles.delete(key);
      removeIndexesKey(indexesKey, index);
    }
    return close.$apply(handle, arguments as unknown as [cb?: () => void]);
  };
  $assert(handles.has(key) === false);
  handles.set(key, handle);
  cb(message.errno, handle, message);
}

// Round-robin. Master distributes handles across workers.
function rr(message, { indexesKey, index }: { indexesKey: string; index: number }, cb: GetServerCallback) {
  const errno = message.errno;
  if (errno) return cb(errno, null, message);

  let key = message.key;

  let fakeHandle: Timer | null = null;

  function ref() {
    if (!fakeHandle) {
      fakeHandle = setInterval(noop, TIMEOUT_MAX);
    }
  }

  function unref() {
    if (fakeHandle) {
      clearInterval(fakeHandle);
      fakeHandle = null;
    }
  }

  function listen(_backlog: number) {
    // TODO(bnoordhuis) Send a message to the primary that tells it to
    // update the backlog size. The actual backlog should probably be
    // the largest requested size by any worker.
    return 0;
  }

  function close() {
    // lib/net.js treats server._handle.close() as effectively synchronous.
    // That means there is a time window between the call to close() and
    // the ack by the primary process in which we can still receive handles.
    // onconnection() below handles that by sending those handles back to
    // the primary.
    if (key === undefined) return;
    unref();
    // If the handle is the last handle in process,
    // the parent process will delete the handle when worker process exits.
    // So it is ok if the close message get lost.
    // See the comments of https://github.com/nodejs/node/pull/46161
    sendClose(key);
    handles.delete(key);
    removeIndexesKey(indexesKey, index);
    key = undefined;
  }

  function getsockname(out: object) {
    if (key) ObjectAssign(out, message.sockname);

    return 0;
  }

  // Faux handle. net.Server is not associated with handle,
  // so we control its state(ref or unref) by setInterval.
  const handle: RoundRobinFauxHandle = { close, listen, ref, unref };
  handle.ref();
  if (message.sockname) {
    handle.getsockname = getsockname; // TCP handles only.
  }

  $assert(handles.has(key) === false);
  handles.set(key, handle);
  cb(0, handle, message);
}

// Round-robin connection.
function onconnection(message, handle: ConnectionHandle) {
  const key = message.key;
  const server = handles.get(key);
  let accepted = server !== undefined;

  if (accepted && server![owner_symbol]) {
    const self: HandleOwner = server![owner_symbol];
    if (self.maxConnections != null && self._connections >= self.maxConnections && !self.dropMaxConnection) {
      accepted = false;
    }
  }

  send({ ack: message.seq, accepted });

  if (accepted) (server as RoundRobinFauxHandle).onconnection!(0, handle);
  else handle.close();
}

function send(message: object, cb?: ReplyCallback) {
  if (!process.connected) return false;
  const wire = { __proto__: null, cmd: "NODE_CLUSTER", ...message, seq };
  if (typeof cb === "function") callbacks.$set(seq, cb);
  seq += 1;
  return process.send!(wire, undefined, kInternalSendOptions);
}

function sendClose(key: string) {
  lastClose = seq;
  send({ act: "close", key });
}

// Extend generic Worker with methods specific to worker processes.
Worker.prototype.disconnect = function (this: ClusterWorker) {
  if (USES_THREADS) require("internal/threads").checkNotSpawned("A cluster worker", "Make the call there");
  if (this.state !== "disconnecting" && this.state !== "destroying") {
    this.state = "disconnecting";
    this._disconnect!();
  }

  return this;
};

Worker.prototype._disconnect = function (this: ClusterWorker, primaryInitiated?) {
  this.exitedAfterDisconnect = true;
  let waitingCount = 1;

  function checkWaitingCount() {
    waitingCount--;

    if (waitingCount === 0) {
      // If disconnect is worker initiated, wait for ack to be sure
      // exitedAfterDisconnect is properly set in the primary, otherwise, if
      // it's primary initiated there's no need to send the
      // exitedAfterDisconnect message
      if (primaryInitiated) {
        if (process.connected) process.disconnect!();
      } else {
        send({ act: "exitedAfterDisconnect" }, () => {
          if (process.connected) process.disconnect!();
        });
      }
    }
  }

  handles.forEach(handle => {
    waitingCount++;

    if (handle[owner_symbol]) (handle[owner_symbol] as HandleOwner).close(checkWaitingCount);
    else (handle as SharedHandle | RoundRobinFauxHandle).close(checkWaitingCount);
  });

  handles.clear();
  checkWaitingCount();
};

Worker.prototype.destroy = function (this: ClusterWorker) {
  if (USES_THREADS) require("internal/threads").checkNotSpawned("A cluster worker", "Make the call there");
  if (this.state === "destroying") return;

  this.exitedAfterDisconnect = true;
  if (!this.isConnected()) {
    process.exit(kNoFailure);
  } else {
    this.state = "destroying";
    send({ act: "exitedAfterDisconnect" }, () => process.disconnect!());
    process.once("disconnect", () => process.exit(kNoFailure));
  }
};
