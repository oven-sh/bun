// A socket that is bound and neither listens nor is connected yet: what Node's TCP and Pipe handles are after bind().
const rawBind: (
  addressType: number,
  address: string,
  port: number,
  flags: number,
  isShared: boolean,
) => { fd: number; port: number } | number = $bindgen("node_cluster_binding.bind.ts", "clusterRawBind");
const closeFd: (fd: number) => void = $bindgen("node_cluster_binding.bind.ts", "clusterCloseHandle");
const isUnconnected: (fd: number) => boolean = $bindgen("node_cluster_binding.bind.ts", "isUnconnectedStream");
const { UV_EACCES, UV_EBADF, UV_EINVAL, UV_ENAMETOOLONG, UV_ENOENT, UV_ENOTSUP } = process.binding("uv");
const UV_TCP_REUSEPORT = 2;
const { afterClose } = require("internal/handle_wrap");
const { owner_symbol } = require("internal/async_hooks_tick").symbols;

// libuv removes the file of a path that it bound when it closes the handle.
function unlinkBoundPath(path: string) {
  if (process.platform === "win32" || path.charCodeAt(0) === 0) return;
  try {
    require("internal/fs/binding").unlinkSync(path);
  } catch {}
}

/** Windows: what holds the name of a pipe, which has no descriptor. */
const reservations = new WeakMap<BoundHandle, number>();

/** Returns the name, which is then free to listen on. */
function releasePipeName(handle: BoundHandle): string | undefined {
  const reservation = reservations.get(handle);
  if (reservation === undefined) return undefined;
  reservations.delete(handle);
  $bindgen("node_cluster_binding.bind.ts", "releaseNamedPipe")(reservation);
  return handle.path;
}

/** Who accepts the connections of a socket that several servers have. */
type Acceptor = { server: any; handle: any; isClosed: boolean };
const acceptors = new WeakMap<object, Acceptor>();

/** The handle of a `net.Server` that was passed to the listen() of another server. In Node the two have the same one. */
class SharedListener {
  #acceptor: Acceptor;

  constructor(acceptor: Acceptor) {
    this.#acceptor = acceptor;
  }

  /** The other server can have closed the socket, and listen on another one by now. */
  #server() {
    const { server, handle, isClosed } = this.#acceptor;
    return !isClosed && server._handle === handle ? server : undefined;
  }

  close(callback?: () => void) {
    if (this.#server() !== undefined) this.#acceptor.handle.stop(false);
    this.#acceptor.isClosed = true;
    if (typeof callback === "function") afterClose(callback);
  }

  getsockname(out: object) {
    const server = this.#server();
    if (server === undefined) return UV_EBADF;
    Object.assign(out, server.address());
    return 0;
  }

  ref() {
    this.#server()?.ref();
  }

  unref() {
    this.#server()?.unref();
  }
}

class BoundHandle {
  /** -1 once a socket or a server has taken the descriptor. */
  fd = -1;
  path: string | undefined = undefined;
  address: string | undefined = undefined;
  family: string | undefined = undefined;
  port = -1;
  /** The handle of a listening `net.Server` that `fd` is a duplicate of. */
  listener: any = undefined;
  #hasRef = true;
  /** The server that listens on it. In Node this is the handle of that server. */
  #server: any = undefined;

  ref() {
    this.#hasRef = true;
    this.#server?.ref();
  }

  unref() {
    this.#hasRef = false;
    this.#server?.unref();
  }

  hasRef() {
    return this.#hasRef;
  }

  didListen(server: any) {
    this.fd = -1;
    this.#server = server;
    if (!this.#hasRef) server.unref();
    const { listener } = this;
    if (listener === undefined) return;
    this.listener = undefined;
    listener.stop(false);
    require("internal/shared").asyncWrap.hooks?.destroyResource(listener);
    const handle = server._handle;
    const acceptor = Object.assign(acceptors.get(listener) ?? { isClosed: false }, { server, handle });
    acceptors.set(handle, acceptor);
    listener[owner_symbol]._handle = new SharedListener(acceptor);
  }

  close(callback?: () => void) {
    const { fd, path } = this;
    if (process.platform === "win32") releasePipeName(this);
    this.fd = -1;
    this.path = undefined;
    this.#server = undefined;
    this.#hasRef = false;
    closeFd(fd);
    if (path !== undefined) unlinkBoundPath(path);
    if (typeof callback === "function") afterClose(callback);
  }
}

function bindTCP(handle: BoundHandle, addressType: number, address: string, port: number, flags: number): number {
  if (handle.fd !== -1) return UV_EINVAL;
  if (process.platform === "win32" && flags & UV_TCP_REUSEPORT) return UV_ENOTSUP;
  const bound = rawBind(addressType, address, port, flags, false);
  if (typeof bound === "number") return bound;
  handle.fd = bound.fd;
  handle.port = bound.port;
  handle.family = addressType === 6 ? "IPv6" : "IPv4";
  handle.address = new (require("node:net").SocketAddress)({ address, family: `ipv${addressType}` }).address;
  return 0;
}

class TCP extends BoundHandle {
  bind(address: string, port: number, flags = 0): number {
    return bindTCP(this, 4, address, port, flags);
  }

  bind6(address: string, port: number, flags = 0): number {
    return bindTCP(this, 6, address, port, flags);
  }

  getsockname(out: { address?: string; family?: string; port?: number }): number {
    if (this.fd === -1) return UV_EINVAL;
    out.address = this.address;
    out.family = this.family;
    out.port = this.port;
    return 0;
  }
}

class Pipe extends BoundHandle {
  bind(path: string): number {
    if (this.fd !== -1) return UV_EINVAL;
    if (process.platform === "win32") {
      if (reservations.has(this)) return UV_EINVAL;
      const reservation = $bindgen("node_cluster_binding.bind.ts", "reserveNamedPipe")(path);
      if (reservation < 0) return reservation;
      reservations.set(this, reservation);
      this.path = path;
      return 0;
    }
    const bound = rawBind(-1, path, -1, 0, false);
    // As uv_pipe_bind2(UV_PIPE_NO_TRUNCATE) reports them.
    if (typeof bound === "number")
      return bound === UV_ENOENT ? UV_EACCES : bound === UV_ENAMETOOLONG ? UV_EINVAL : bound;
    this.fd = bound.fd;
    this.path = path;
    return 0;
  }
}

function open(fd: number): BoundHandle {
  const name = $bindgen("node_cluster_binding.bind.ts", "clusterSockName")(fd);
  return Object.assign(name === undefined ? new Pipe() : new TCP(), name, { fd });
}

function toListenHandle(handle: any): BoundHandle | undefined {
  if (handle instanceof BoundHandle) return handle;
  const owner = handle[owner_symbol];
  if (!(owner instanceof require("node:net").Server) || owner._handle !== handle) return undefined;
  if (typeof owner.address() === "string") return undefined;
  const fd = $bindgen("ipc_host.bind.ts", "duplicateSocket")(handle);
  return fd < 0 ? undefined : Object.assign(new TCP(), { fd, listener: handle });
}

export default { BoundHandle, TCP, Pipe, isUnconnected, open, releasePipeName, toListenHandle };
