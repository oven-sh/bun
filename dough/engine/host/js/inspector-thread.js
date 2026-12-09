"use strict";
// The thread that talks to the clients of the inspector
const { send, take } = require("internal/messages");
const KINDS = (exports.KINDS = { CONNECT: 10, MESSAGES: 11, DISCONNECT: 12, STARTED: 13, READY: 14, CONTROL: 15 });

exports.begin = function ({ urls, isServer, isNode }) {
  const line = binding.parentLine;
  const receivers = new Map();
  let lastId = 0;
  let control;

  function connect(context, leavesLoopAlone, receive) {
    receivers.set(++lastId, receive);
    send(line, KINDS.CONNECT, [lastId, !leavesLoopAlone]);
    return { id: lastId };
  }

  function write(message) {
    send(line, KINDS.MESSAGES, [this.id, typeof message === "string" ? [message] : message]);
  }

  function disconnect() {
    if (receivers.delete(this.id)) send(line, KINDS.DISCONNECT, [this.id]);
  }

  function started(url, callback, error) {
    control = callback ?? control;
    send(line, KINDS.STARTED, [url, error]);
  }

  binding.referenceLine(line, true);
  binding.listen(line, () => {
    const message = take(line);
    if (message === undefined) return false;
    if (message.kind === KINDS.CONTROL) control?.(message.data);
    else receivers.get(message.data[0])?.(message.data[1]);
  });
  require("process");
  binding.onUnhandled = () => true;
  const serve = require("internal/bun/debugger");
  for (const [url, isAutomatic] of urls) serve(1, url, connect, write, disconnect, isAutomatic, isServer, isNode, started);
  send(line, KINDS.READY);
};
