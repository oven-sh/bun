const answer = event => postMessage(typeof event.currentTarget.process.finalization);
function listen() {
  for (onmessage of [answer]);
}
queueMicrotask(listen);
