// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/socket_list.js
const EventEmitter = require("node:events");

function noop() {}

function send(child, message: object, swallowErrors?: boolean) {
  if (child._send !== undefined) child._send(message, undefined, swallowErrors);
  else child.send(message, swallowErrors ? noop : undefined);
}

// This object keeps track of the sockets that are sent
class SocketListSend extends EventEmitter {
  key: string;
  child: any;

  constructor(child, key: string) {
    super();
    this.key = key;
    this.child = child;
    child.once("exit", () => this.emit("exit", this));
  }

  _request(msg: object, cmd: string, swallowErrors: boolean, callback: (error: Error | null, reply?: any) => void) {
    const { child, key } = this;

    if (!child.connected) return onclose();
    send(child, msg, swallowErrors);

    function onclose() {
      child.removeListener("internalMessage", onreply);
      callback($ERR_CHILD_CLOSED_BEFORE_REPLY("Child closed before reply received"));
    }

    function onreply(msg) {
      if (!(msg.cmd === cmd && msg.key === key)) return;
      child.removeListener("disconnect", onclose);
      child.removeListener("internalMessage", onreply);

      callback(null, msg);
    }

    child.once("disconnect", onclose);
    child.on("internalMessage", onreply);
  }

  close(callback) {
    this._request({ cmd: "NODE_SOCKET_NOTIFY_CLOSE", key: this.key }, "NODE_SOCKET_ALL_CLOSED", true, callback);
  }

  getConnections(callback) {
    this._request({ cmd: "NODE_SOCKET_GET_COUNT", key: this.key }, "NODE_SOCKET_COUNT", false, (err, msg) => {
      if (err) return callback(err);
      callback(null, msg.count);
    });
  }
}

function onempty(self: SocketListReceive) {
  if (!self.child.connected) return;
  send(self.child, { cmd: "NODE_SOCKET_ALL_CLOSED", key: self.key }, true);
}

// This object keeps track of the sockets that are received
class SocketListReceive extends EventEmitter {
  connections = 0;
  key: string;
  child: any;

  constructor(child, key: string) {
    super();
    this.key = key;
    this.child = child;

    child.on("internalMessage", msg => {
      if (msg.key !== this.key) return;

      if (msg.cmd === "NODE_SOCKET_NOTIFY_CLOSE") {
        // Already empty
        if (this.connections === 0) return onempty(this);

        // Wait for sockets to get closed
        this.once("empty", onempty);
      } else if (msg.cmd === "NODE_SOCKET_GET_COUNT") {
        if (!child.connected) return;
        send(child, { cmd: "NODE_SOCKET_COUNT", key: this.key, count: this.connections });
      }
    });
  }

  add(obj) {
    this.connections++;

    // Notify the previous owner of the socket about its state change
    obj.socket.once("close", () => {
      this.connections--;

      if (this.connections === 0) this.emit("empty", this);
    });
  }
}

const sent = new WeakMap<object, Set<string>>();
const received = new WeakMap<object, Map<string, SocketListReceive>>();
// By socket: the server that it came from, for the other end of the channel.
const keys = new WeakMap<object, string>();

function willSend(child: object, socket) {
  const { server } = socket;
  // The servers of node:http count their connections themselves, and a TLS socket cannot be sent.
  if (!socket._handle || require("internal/shared").optionOf(socket, "encrypted") || server?._workers === undefined)
    return;
  const key = server._connectionKey;
  keys.set(socket, key);
  let known = sent.get(child);
  if (known === undefined) sent.set(child, (known = new Set()));
  if (known.has(key)) return;
  known.add(key);
  server._setupWorker(new SocketListSend(child, key));
}

function takeKey(socket: object) {
  const key = keys.get(socket);
  keys.delete(socket);
  return key;
}

function setKey(socket: object, key: string) {
  keys.set(socket, key);
}

function didReceive(child: object, socket: object) {
  const key = takeKey(socket);
  if (!key) return;
  let lists = received.get(child);
  if (lists === undefined) received.set(child, (lists = new Map()));
  let list = lists.get(key);
  if (list === undefined) lists.set(key, (list = new SocketListReceive(child, key)));
  list.add({ socket });
}

// To hand out `process`, even as the receiver of send() or of a listener, would keep all its members in a compiled program.
const parent = {
  get connected() {
    return process.connected;
  },
  on(_event: "internalMessage", listener: (message: unknown) => void) {
    process.on("internalMessage" as "message", message => listener(message));
  },
  send(message: object, callback?: () => void) {
    const { send } = process;
    send!(message, callback!);
  },
};

function didReceiveFromParent(socket: object) {
  didReceive(parent, socket);
}

export default { SocketListSend, SocketListReceive, willSend, takeKey, setKey, didReceive, didReceiveFromParent };
