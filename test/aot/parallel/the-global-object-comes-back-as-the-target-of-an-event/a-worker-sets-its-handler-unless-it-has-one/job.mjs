const answer = event => postMessage(typeof event.currentTarget.process.finalization);
function listen() {
  globalThis.onmessage ??= answer.bind(null);
}
queueMicrotask(listen);
