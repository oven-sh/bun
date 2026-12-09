// A port in a message to a port in a message that nobody reads
function nested(depth) {
  const { port1, port2 } = new MessageChannel();
  const closed = new Promise(resolve => port1.addEventListener("close", resolve));
  port1.onmessage = () => {};
  let last = port2;
  for (let i = 0; i < depth; i++) {
    const around = new MessageChannel();
    around.port1.postMessage(last, [last]);
    last = around.port2;
  }
  const worker = new Worker("data:text/javascript,");
  worker.postMessage(last, [last]);
  worker.terminate();
  return closed;
}
(async () => {
  for (const depth of [0, 1, 2, 5]) await nested(depth), console.log("closed", depth);
})();
