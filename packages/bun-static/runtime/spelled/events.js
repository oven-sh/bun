// The functions of node:events that look at an emitter.
// Spelled, without the system library: \b(listenerCount|getEventListeners)\b

EventEmitter.listenerCount = function listenerCount(emitter, type) {
  return typeof emitter?.listenerCount === "function"
    ? emitter.listenerCount(type)
    : numberOnly(fallBack(listenerCount, undefined, emitter, type));
};
EventEmitter.getEventListeners = function getEventListeners(emitter, type) {
  return typeof emitter?.listeners === "function"
    ? emitter.listeners(type)
    : hostOnly(fallBack(getEventListeners, undefined, emitter, type));
};
