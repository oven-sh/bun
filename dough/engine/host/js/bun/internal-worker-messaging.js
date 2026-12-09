// From Bun's src/js/internal/worker/messaging by tools/port-node.ts
"use strict";
const { $ERR_WORKER_MESSAGING_ERRORED, $ERR_WORKER_MESSAGING_FAILED, $ERR_WORKER_MESSAGING_SAME_THREAD, $ERR_WORKER_MESSAGING_TIMEOUT } = require("internal/node-natives");
var { validateNumber } = require("internal/bun/validators"), { SafeMap } = require("internal/bun/primordials"), messageTypes = {
  REGISTER_MAIN_THREAD_PORT: "registerMainThreadPort",
  UNREGISTER_MAIN_THREAD_PORT: "unregisterMainThreadPort",
  SEND_MESSAGE_TO_WORKER: "sendMessageToWorker",
  RECEIVE_MESSAGE_FROM_WORKER: "receiveMessageFromWorker"
}, currentThreadId = 0, isMainThread = !0, MessageChannel, threadsPorts = new SafeMap, mainThreadPort, WORKER_MESSAGING_SHARED_DATA = 8, WORKER_MESSAGING_STATUS_INDEX = 0, WORKER_MESSAGING_RESULT_INDEX = 1, WORKER_MESSAGING_RESULT_DELIVERED = 0, WORKER_MESSAGING_RESULT_NO_LISTENERS = 1, WORKER_MESSAGING_RESULT_LISTENER_ERROR = 2;
function initThreadInfo(threadId, mainThread, MessageChannelCtor) {
  currentThreadId = threadId, isMainThread = mainThread, MessageChannel = MessageChannelCtor;
}
function handleMessageFromThread(message) {
  switch (message.type) {
    case messageTypes.REGISTER_MAIN_THREAD_PORT: {
      let { threadId, port } = message;
      threadsPorts.set(threadId, port), port.on("message", handleMessageFromThread), port.on("close", () => {
        if (threadsPorts.get(threadId) === port)
          threadsPorts.delete(threadId);
      }), port.unref();
      break;
    }
    case messageTypes.UNREGISTER_MAIN_THREAD_PORT: {
      let port = threadsPorts.get(message.threadId);
      if (port)
        port.close(), threadsPorts.delete(message.threadId);
      break;
    }
    case messageTypes.SEND_MESSAGE_TO_WORKER: {
      let { source, destination, value, transferList, memory } = message;
      sendMessageToWorker(source, destination, value, transferList, memory);
      break;
    }
  }
}
function handleMessageFromMainThread(message) {
  switch (message.type) {
    case messageTypes.RECEIVE_MESSAGE_FROM_WORKER:
      receiveMessageFromWorker(message.source, message.value, message.memory);
      break;
  }
}
function sendMessageToWorker(source, destination, value, transferList, memory) {
  if (destination === 0) {
    receiveMessageFromWorker(source, value, memory);
    return;
  }
  let port = threadsPorts.get(destination);
  if (!port) {
    let status = new Int32Array(memory);
    Atomics.store(status, WORKER_MESSAGING_RESULT_INDEX, WORKER_MESSAGING_RESULT_NO_LISTENERS), Atomics.store(status, WORKER_MESSAGING_STATUS_INDEX, 1), Atomics.notify(status, WORKER_MESSAGING_STATUS_INDEX, 1);
    return;
  }
  port.postMessage({
    type: messageTypes.RECEIVE_MESSAGE_FROM_WORKER,
    source,
    value,
    memory
  }, transferList);
}
function receiveMessageFromWorker(source, value, memory) {
  let response = WORKER_MESSAGING_RESULT_NO_LISTENERS, listeners = process.listeners("workerMessage"), listenerCount = listeners.length;
  if (listenerCount > 0)
    try {
      for (let i = 0;i < listenerCount; i++)
        listeners[i].call(process, value, source);
      response = WORKER_MESSAGING_RESULT_DELIVERED;
    } catch {
      response = WORKER_MESSAGING_RESULT_LISTENER_ERROR;
    }
  let status = new Int32Array(memory);
  Atomics.store(status, WORKER_MESSAGING_RESULT_INDEX, response), Atomics.store(status, WORKER_MESSAGING_STATUS_INDEX, 1), Atomics.notify(status, WORKER_MESSAGING_STATUS_INDEX, 1);
}
function createMessagingChannel() {
  let { port1, port2 } = new MessageChannel;
  return { portToMain: port1, portToWorker: port2 };
}
function registerMainThreadPort(threadId, portToMain) {
  let registrationMessage = {
    type: messageTypes.REGISTER_MAIN_THREAD_PORT,
    threadId,
    port: portToMain
  };
  if (isMainThread)
    handleMessageFromThread(registrationMessage);
  else if (mainThreadPort)
    mainThreadPort.postMessage(registrationMessage, [portToMain]);
}
function destroyMainThreadPort(threadId) {
  let unregistrationMessage = {
    type: messageTypes.UNREGISTER_MAIN_THREAD_PORT,
    threadId
  };
  if (isMainThread)
    handleMessageFromThread(unregistrationMessage);
  else if (mainThreadPort)
    mainThreadPort.postMessage(unregistrationMessage);
}
var entryEvaluated = !1, pendingMainPortMessages = null;
function handleMessageFromMainThreadGated(message) {
  if (!entryEvaluated) {
    (pendingMainPortMessages ??= []).push(message);
    return;
  }
  handleMessageFromMainThread(message);
}
function setupMainThreadPort(port, setEntryEvaluatedHook) {
  mainThreadPort = port, mainThreadPort.on("message", handleMessageFromMainThreadGated), setEntryEvaluatedHook(() => {
    entryEvaluated = !0;
    let pending = pendingMainPortMessages;
    if (pendingMainPortMessages = null, pending)
      for (let i = 0;i < pending.length; i++)
        handleMessageFromMainThread(pending[i]);
  }), mainThreadPort.unref();
}
async function postMessageToThread(threadId, value, transferList, timeout) {
  if (typeof transferList === "number" && typeof timeout > "u")
    timeout = transferList, transferList = [];
  if (typeof transferList > "u")
    transferList = [];
  if (typeof timeout < "u")
    validateNumber(timeout, "timeout", 0);
  if (threadId === currentThreadId)
    throw $ERR_WORKER_MESSAGING_SAME_THREAD("Cannot send a message to the same thread.");
  let memory = new SharedArrayBuffer(WORKER_MESSAGING_SHARED_DATA), status = new Int32Array(memory), promise = Atomics.waitAsync(status, WORKER_MESSAGING_STATUS_INDEX, 0, timeout).value, message = {
    type: messageTypes.SEND_MESSAGE_TO_WORKER,
    source: currentThreadId,
    destination: threadId,
    value,
    memory,
    transferList
  };
  if (isMainThread)
    handleMessageFromThread(message);
  else if (mainThreadPort)
    mainThreadPort.postMessage(message, transferList);
  else
    Atomics.store(status, WORKER_MESSAGING_RESULT_INDEX, WORKER_MESSAGING_RESULT_NO_LISTENERS), Atomics.store(status, WORKER_MESSAGING_STATUS_INDEX, 1), Atomics.notify(status, WORKER_MESSAGING_STATUS_INDEX, 1);
  if (await promise === "timed-out")
    throw $ERR_WORKER_MESSAGING_TIMEOUT("The operation timed out.");
  else if (status[WORKER_MESSAGING_RESULT_INDEX] === WORKER_MESSAGING_RESULT_NO_LISTENERS)
    throw $ERR_WORKER_MESSAGING_FAILED("The destination thread no longer exists or is not listening for `workerMessage` events.");
  else if (status[WORKER_MESSAGING_RESULT_INDEX] === WORKER_MESSAGING_RESULT_LISTENER_ERROR)
    throw $ERR_WORKER_MESSAGING_ERRORED("The destination thread threw an error while processing the message.");
}
var in_default = {
  initThreadInfo,
  createMessagingChannel,
  registerMainThreadPort,
  destroyMainThreadPort,
  setupMainThreadPort,
  postMessageToThread
};
module.exports = in_default;

// From src/js/internal/worker/messaging.ts:
// worker_threads.postMessageToThread (Node 22+), ported from node's
// lib/internal/worker/messaging.js. The main thread is the hub: every thread keeps a
// control MessagePort to it, and it routes each message to the destination's port.
// Delivery results are reported back through a SharedArrayBuffer + Atomics.
//
// Differences from node: thread info comes from initThreadInfo (Bun assigns threadId
// differently); createMainThreadPort is split into createMessagingChannel (before
// `new Worker`) + registerMainThreadPort (after the threadId exists); and the
// `workerMessage` listeners are invoked directly because Bun's process.emit cannot
// report no-listeners or a throwing listener (see receiveMessageFromWorker).
