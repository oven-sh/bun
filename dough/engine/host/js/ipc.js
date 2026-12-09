"use strict";
// What is done with the messages between processes
const errors = require("internal/errors");
const { withCode } = errors;
const nextTick = binding.nextTick;
const ofSubprocess = new WeakMap();
let buffers;

class End {
  listener;
  worker;

  constructor(handle, mode) {
    this.channel = binding.openChannel(handle, mode === "advanced", this);
  }

  tag(message) {
    return (buffers ??= require("internal/bun/serialization_buffers")).tagBuffers(message);
  }

  untag(value) {
    return (buffers ??= require("internal/bun/serialization_buffers")).restoreBuffers(value);
  }

  encode(o) {
    return require("internal/messages").encodeForProcess(o);
  }

  decode(all, at) {
    return require("internal/records").decode(all, at);
  }

  handle(message, fd) {
    let emit;
    try {
      emit = require("internal/bun/Ipc").parseHandle(this.target, message, fd);
    } catch (e) {
      binding.clusterCloseHandle(fd);
      throw e;
    }
    emit?.();
  }

  lost() {
    binding.warn("Handle did not reach the receiving process correctly", "SentHandleNotReceivedWarning");
  }

  get isConnected() {
    return this.channel?.isConnected() ?? false;
  }

  disconnect() {
    this.channel?.disconnect(this.listener !== undefined);
  }
}

function failed(end, callback, error) {
  if (typeof callback === "function") nextTick(callback, error);
  else if (end instanceof Parent) nextTick(emitError, error);
  else throw error;
  return false;
}

/** `why` it cannot be sent if the channel is closed */
function send(end, why, message, handle, options, callback) {
  let isInternal = false;
  if (typeof handle === "function") [callback, handle] = [handle, undefined];
  else if (typeof options === "function") callback = options;
  else if (options !== undefined) {
    if (typeof options !== "object" || options === null || Array.isArray(options)) throw errors.ERR_INVALID_ARG_TYPE("options", "of type object", options);
    isInternal = options === require("internal/bun/shared").kInternalSendOptions;
  }
  if (!end?.isConnected) return failed(end, callback, withCode("ERR_IPC_CHANNEL_CLOSED", why));
  if (message === undefined) throw errors.ERR_MISSING_ARGS('"message" argument');
  if (typeof message === "symbol" || typeof message === "bigint") {
    throw errors.ERR_INVALID_ARG_TYPE("message", "one of type string, object, number, or boolean", message);
  }
  if (handle == null) return end.channel.send(message, isInternal, callback, -1);
  const [native, wrapped] = require("internal/bun/Ipc").serialize(message, handle, options) ?? [];
  const given = wrapped?.type === "net.Socket" && !options?.keepOpen ? native : undefined;
  const fd = native?.fd ?? -1;
  if (fd < 0) return given?.close(), end.channel.send(message, isInternal, callback, -1);
  let result;
  try {
    result = end.channel.send(wrapped, isInternal, callback, fd, given);
  } catch (e) {
    given?.close();
    throw e;
  }
  if (typeof result === "boolean") return given?.pause(), result;
  given?.close();
  return failed(end, callback, new (require("internal/bun/shared").ErrnoException)(result, "fcntl"));
}

/** In the process that has started the other one */
class Child extends End {
  sequence = 0;
  callbacks = new Map();

  constructor(target, handle, mode, onMessage, onClose) {
    super(handle, mode);
    Object.assign(this, { target, onMessage, onClose });
  }

  message(message, handle) {
    this.onMessage.call(this.target, message, this.target, handle);
  }

  internal(message, fd) {
    if (fd !== undefined) binding.clusterCloseHandle(fd);
    if (Object(message) !== message || this.listener === undefined) return;
    const ack = binding.option(message, "ack"), callback = this.callbacks.get(ack);
    this.callbacks.delete(ack);
    (callback ?? this.listener).call(this.worker, message, null);
  }

  lost(sequence) {
    const callback = this.callbacks.get(sequence);
    if (this.callbacks.delete(sequence)) nextTick(callback, { accepted: false });
    super.lost();
  }

  closed() {
    this.onClose?.call(this.target, true);
  }
}

exports.send = send;
exports.toChild = function (target, ...rest) {
  const end = new Child(target, ...rest);
  ofSubprocess.set(target, end);
  return end;
};

const isInternalMessage = message => Object(message) === message && Object.hasOwn(message, "cmd") && /^NODE_./s.test(typeof message.cmd === "string" ? message.cmd : "");
const emitIfHeard = (name, ...args) => void (binding.listenersOnProcess(name) > 0 && binding.emitOnProcess(name, ...args));
const emitError = error => emitIfHeard("error", error);
const emitMessage = (message, handle) => emitIfHeard(isInternalMessage(message) ? "internalMessage" : "message", message, handle);

/** In the process that has been started */
class Parent extends End {
  target = null;
  /** What has come before anybody has listened. Only for the workers of a cluster */
  held;
  holdsDisconnect = false;
  forCluster = [];

  hold(message, fd) {
    if (this.held === undefined || isInternalMessage(fd === undefined ? message : message.msg)) return false;
    this.held.push(message, fd);
    return true;
  }

  release() {
    if (this.held === undefined) return;
    binding.net().soon(() => {
      if (this.held === undefined) return;
      if (this.held.length === 0) {
        this.held = undefined;
        return void (this.holdsDisconnect && emitIfHeard("disconnect"));
      }
      const [message, fd] = this.held.splice(0, 2);
      this.release();
      if (fd === undefined) emitMessage(message, undefined);
      else super.handle(message, fd);
    });
  }

  message(message) {
    if (!this.hold(message, undefined)) emitMessage(message, undefined);
  }

  handle(message, fd) {
    if (!this.hold(message, fd)) super.handle(message, fd);
  }

  internal(message, handle) {
    if (this.listener !== undefined) return void this.listener.call(this.worker, message, handle);
    if (typeof handle === "number") binding.clusterCloseHandle(handle);
    if (message?.act === "disconnect") this.disconnect();
    this.forCluster.push(message);
  }

  closed() {
    this.worker = this.listener = undefined;
    nextTick(() => (this.held === undefined ? emitIfHeard("disconnect") : (this.holdsDisconnect = true)));
  }
}

let parent;
let pending;
let isOverridden = false;
let isWanted = false;
let ignoresOneListener = false;

function toParent() {
  if (parent !== undefined || pending === undefined) return parent;
  let handle;
  try {
    handle = binding.adoptHandle(pending.fd);
  } catch {
    console.warn("warn: Unable to start IPC socket");
  }
  parent = new Parent(handle, pending.mode);
  parent.channel?.reference(isWanted);
  return parent;
}

function want(yes) {
  isWanted = yes;
  parent?.channel?.reference(yes);
}

/** After a listener for messages or for the end has come or gone */
exports.listenersChanged = function (isAdded) {
  const forEnd = binding.listenersOnProcess("disconnect");
  const count = binding.listenersOnProcess("message") + forEnd - (forEnd > 0 && ignoresOneListener ? 1 : 0);
  if (count !== (isAdded ? 1 : 0)) return;
  if (isAdded) toParent();
  if (!isOverridden) want(isAdded);
  if (isAdded) parent.release();
};

exports.install = function (p, fd, mode, isWorker) {
  pending = { fd, mode };
  let control;
  Object.defineProperty(p, "connected", { __proto__: null, get: () => parent?.isConnected ?? true, set() {}, enumerable: true, configurable: true });
  Object.defineProperty(p, "channel", {
    __proto__: null,
    get() {
      control ??= new (class Control extends require("events") {
        ref() {
          exports.natives.setRef(true);
        }
        unref() {
          exports.natives.setRef(false);
        }
      })();
      return (p.channel = control);
    },
    set(value) {
      Object.defineProperty(p, "channel", { __proto__: null, value, writable: true, enumerable: true, configurable: true });
    },
    enumerable: true,
    configurable: true,
  });
  Object.assign(p, {
    send(message) {
      return send(toParent(), "Channel closed", ...arguments);
    },
    disconnect(_) {
      if (toParent().isConnected) parent.disconnect();
      else emitError(withCode("ERR_IPC_DISCONNECTED", "IPC channel is already disconnected"));
    },
  });
  if (isWorker) toParent().held = [];
};

exports.natives = {
  emitHandleIPCMessage(target, message, handle) {
    if (target !== null) ofSubprocess.get(target)?.message(message, handle);
    else if (binding.option(message, "cmd") === "NODE_CLUSTER") parent.internal(message, handle);
    else emitMessage(message, handle);
  },
  onInternalMessageChild(worker, listener) {
    const end = toParent();
    if (end === undefined) return;
    Object.assign(end, { worker, listener });
    for (const message of end.forCluster.splice(0)) end.internal(message, null);
  },
  onInternalMessagePrimary(subprocess, worker, listener) {
    const end = ofSubprocess.get(subprocess);
    if (end !== undefined) Object.assign(end, { worker, listener });
  },
  sendHelperPrimary(subprocess, message, handle, callback) {
    const end = ofSubprocess.get(subprocess);
    if (end?.channel === undefined) return null;
    if (handle != null) {
      if (handle.fd === undefined) throw new Error("cluster handle is missing 'fd'");
      if (typeof handle.fd !== "number") throw errors.ERR_INVALID_ARG_TYPE("handle.fd", "of type number", handle.fd);
      if (handle.fd < 0) return null;
      message.$hasHandle = true;
    }
    const sequence = (message.seq = end.sequence++);
    if (callback !== undefined) end.callbacks.set(sequence, callback);
    const result = end.channel.send(message, true, null, handle?.fd ?? -1, undefined, sequence);
    if (typeof result === "boolean") return result;
    end.callbacks.delete(sequence);
    return null;
  },
  setRef(yes) {
    isOverridden = true;
    if (yes) toParent();
    want(yes);
  },
  channelIgnoreOneDisconnectEventListener() {
    ignoresOneListener = true;
  },
};
