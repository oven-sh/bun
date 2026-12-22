// The engine starts between a rejection and the message that handles it.
let count = 0;
const checkpoint = () => ++count === +process.env.ENGINE_AT && new Function("/* bun:jsc */")();
process.on("unhandledRejection", reason => console.log("unhandled", reason));
setImmediate(() => {
  const { port1, port2 } = new MessageChannel();
  const caught = Promise.reject("caught");
  Promise.reject("left");
  port1.onmessage = () => (console.log("message"), caught.catch(() => {}), port1.close());
  checkpoint();
  port2.postMessage(0);
  checkpoint();
});
