// As promise-order.js, for a closed program. There only a built-in of the engine can subscribe.
const out = [];
const log = text => void out.push(text);
async function play(isEarly) {
  let reject;
  const promise = new Promise((_, f) => void (reject = f));
  promise.catch(() => log("a"));
  WebAssembly.compileStreaming(promise).catch(reason => log("b" + reason));
  promise.catch(() => log("c")).then(() => log("d"));
  if (isEarly) reject(1);
  log(`${Bun.peek.status(promise)}`);
  WebAssembly.compileStreaming(promise).catch(reason => log("e" + reason));
  promise.catch(() => log("f")).then(() => log("g"));
  reject(2);
  await new Promise(resolve => setImmediate(resolve));
  console.log(out.splice(0).join());
}

if (process.argv[2]) for (const isEarly of [false, true]) await play(isEarly);
else console.log("all");
