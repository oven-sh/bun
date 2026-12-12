const answer = event => postMessage(typeof event.currentTarget.process.finalization);
function listen() {
  self.onmessage = answer;
}
queueMicrotask(listen);
