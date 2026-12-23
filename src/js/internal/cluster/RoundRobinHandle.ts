import type { ClusterWorker, SendReply } from "internal/cluster/Worker";

const { append, init, isEmpty, peek, remove } = require("internal/linkedlist");
const { kHandle } = require("internal/shared");
const { lacksZone } = require("internal/net/isIP");

let net: $BunModules["node:net"] | undefined;

const sendHelper = $bindgen("node_cluster_binding.bind.ts", "sendHelperPrimary");
const uvTranslateSysError: (errno: number) => number = $bindgen("node_util_binding.bind.ts", "uvTranslateSysError");
const { UV_EINVAL } = process.binding("uv");

const ArrayIsArray = Array.isArray;

const UV_TCP_IPV6ONLY = 1;

export default class RoundRobinHandle {
  key: string;
  all: Map<number, ClusterWorker>;
  free: Map<number, ClusterWorker>;
  handles;
  handle: $Node.NetServer["_handle"];
  server: $Node.NetServer | null;
  listening: boolean;
  inFlight: Map<number, AcceptedHandle>;
  errno = 0;
  declare data: unknown;

  constructor(key: string, address, { port, fd, flags, backlog, readableAll, writableAll }) {
    net ??= require("node:net");
    this.key = key;
    this.all = new Map();
    this.free = new Map();
    this.handles = init(Object.create(null));
    this.handle = null;
    this.listening = false;
    this.inFlight = new Map();
    this.server = net.createServer(
      { pauseOnConnect: true, allowHalfOpen: true },
      RoundRobinHandle.prototype.onServerConnection.bind(this),
    );

    try {
      if (fd >= 0) this.server.listen({ fd, backlog });
      else if (port >= 0) {
        this.server.listen({
          port,
          host: address,
          // Currently, net module only supports `ipv6Only` option in `flags`.
          ipv6Only: !!(flags & UV_TCP_IPV6ONLY),
          backlog,
        });
      } else
        this.server.listen({
          path: address,
          backlog,
          readableAll,
          writableAll,
        }); // UNIX socket path.
    } catch {
      // net validates these in the worker, so only a message it didn't write gets here.
      this.errno = UV_EINVAL;
    }
    this.server.once("listening", RoundRobinHandle.prototype.onServerListening.bind(this));
  }

  onServerConnection(socket: $Node.Socket) {
    const handle = makeAcceptedHandle(socket);
    socket.on("error", noop);
    socket.once("close", RoundRobinHandle.prototype.onAcceptedSocketClose.bind(this, handle));
    this.distribute(0, handle);
  }

  onAcceptedSocketClose(handle: AcceptedHandle) {
    remove(handle);
    const inFlight = this.inFlight;
    for (const [id, pending] of inFlight) {
      if (pending === handle) {
        inFlight.delete(id);
        const worker = this.all.get(id);
        if (worker !== undefined) this.handoff(worker);
        break;
      }
    }
  }

  onServerListening() {
    this.listening = true;
    this.handle = this.server!._handle;
  }

  add(worker: ClusterWorker, send: SendReply) {
    $assert(this.all.has(worker.id) === false);
    this.all.set(worker.id, worker);
    const { errno } = this;
    if (errno) return send(errno, null, null);

    const done = () => {
      if (this.handle!.getsockname && typeof this.server!.address() === "object") {
        const out: $Node.SocketName = {};
        this.handle!.getsockname!(out);
        // The worker prints this address as its own: Node.js prints a link-local one with its zone.
        if (lacksZone(out.address)) this.handle!.getsockname!(out, true);
        // TODO(bnoordhuis) Check err.
        send(null, { sockname: out }, null);
      } else {
        send(null, null, null); // UNIX socket.
      }

      this.handoff(worker); // In case there are connections pending.
    };

    if (this.listening) return done();

    // Still busy binding.
    this.server!.once("listening", done);
    this.server!.once("error", (err: { errno?: unknown }) => {
      const raw = typeof err.errno === "number" && err.errno !== 0 ? err.errno : null;
      send(raw != null ? uvTranslateSysError(raw) : UV_EINVAL, null, null);
    });
  }

  has(worker: ClusterWorker) {
    return this.all.has(worker.id);
  }

  // Returns the listener's file descriptor, or -1 if it isn't listening yet or remove() already closed it.
  get fd() {
    const fd = this.server?._handle?.fd;
    return typeof fd === "number" ? fd : -1;
  }

  // With the channel still up the unacked newconn is settled by its ack; once it is gone, a crashed worker's goes to another worker and a disconnected worker's (already settled by it) is dropped.
  remove(worker: ClusterWorker, channelGone = false) {
    if (channelGone) {
      const pending = this.inFlight.get(worker.id);
      if (pending !== undefined) {
        this.inFlight.delete(worker.id);
        const others = this.all.size - (this.all.has(worker.id) ? 1 : 0);
        if (!worker.exitedAfterDisconnect && others > 0) this.distribute(0, pending);
        else pending.close();
      }
    }

    const existed = this.all.delete(worker.id);

    if (!existed) return false;

    this.free.delete(worker.id);

    if (this.all.size !== 0) return false;

    // Winding down: whatever is still in flight is the workers' now; drop the primary's copies.
    for (const pending of this.inFlight.values()) pending.close();
    this.inFlight.clear();

    while (!isEmpty(this.handles)) {
      const handle: AcceptedHandle = peek(this.handles);
      handle.close();
      remove(handle);
    }

    this.server?.close();
    this.server = null;
    this.handle = null;
    return true;
  }

  distribute(err: number, handle: AcceptedHandle) {
    // If `accept` fails just skip it (handle is undefined)
    if (err) {
      return;
    }
    append(this.handles, handle);
    // eslint-disable-next-line node-core/no-array-destructuring
    const [workerEntry] = this.free; // this.free is a SafeMap

    if (ArrayIsArray(workerEntry)) {
      const { 0: workerId, 1: worker } = workerEntry;
      this.free.delete(workerId);
      this.handoff(worker);
    }
  }

  handoff(worker: ClusterWorker) {
    if (!this.all.has(worker.id)) {
      return; // Worker is closing (or has closed) the server.
    }

    for (;;) {
      const handle: AcceptedHandle | null = peek(this.handles);

      if (handle === null) {
        this.free.set(worker.id, worker); // Add to ready queue again.
        return;
      }

      remove(handle);

      const message = { act: "newconn", key: this.key };

      this.inFlight.set(worker.id, handle);
      const sent = sendHelper(worker.process[kHandle], message, handle, reply => {
        if (this.inFlight.get(worker.id) !== handle) return;
        this.inFlight.delete(worker.id);
        if (reply.accepted) handle.close();
        else this.distribute(0, handle); // Worker is shutting down. Send to another.

        this.handoff(worker);
      });
      if (sent !== null) return;

      const { id } = worker;
      this.inFlight.delete(id);
      if (handle.fd < 0) {
        // Peer went away while queued: drop it and move on to the next connection.
        handle.close();
        continue;
      }
      this.distribute(0, handle);
      if (this.all.has(id)) {
        this.free.set(id, worker);
      }
      return;
    }
  }
}

function noop() {}

type AcceptedHandle = ReturnType<typeof makeAcceptedHandle>;

function makeAcceptedHandle(socket: $Node.Socket) {
  return {
    get fd() {
      const nativeSocket = socket._handle;
      return socket.destroyed || !nativeSocket ? -1 : nativeSocket.fd;
    },
    close(cb?: () => void) {
      socket.destroy();
      if (typeof cb === "function") process.nextTick(cb);
    },
  };
}
