const answer = event => postMessage(typeof event.currentTarget.process.finalization);
function listen() {
  [onmessage] = [answer];
}
queueMicrotask(listen);
