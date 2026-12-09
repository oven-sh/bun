// What may be in a list of things to be transferred, and what is said of the rest.
const threads = require("node:worker_threads");
const tried = f => {
  try {
    return String(f());
  } catch (e) {
    return `${e.name} ${e.code} ${e.message}`;
  }
};
const entries = () => {
  const open = new MessageChannel().port1, closed = new MessageChannel().port1, [twice, detached, marked] = [1, 2, 3].map(n => new ArrayBuffer(n)), markedPort = new MessageChannel().port1, markedObject = {};
  detached.transfer();
  closed.close();
  [marked, markedPort, markedObject].forEach(require("node:worker_threads").markAsUntransferable);
  return {
    number: [1], object: [{}], twice: [twice, twice], detached: [detached], portTwice: [open, open], closed: [closed], shared: [new SharedArrayBuffer(1)], marked: [marked],
    markedPort: [markedPort], markedObject: [markedObject], memory: [new WebAssembly.Memory({ initial: 1 }).buffer], heir: [Object.create(MessagePort.prototype)], view: [new Uint8Array(1)],
  };
};
const lists = () => {
  const giving = iterator => ({ [Symbol.iterator]: () => iterator });
  const all = { one: 1, text: "ab", empty: {}, none: null, hole: [,], notCallable: { [Symbol.iterator]: 1 }, noIterator: giving(1), noNext: giving({}), noStep: giving({ next: () => 1 }), set: new Set([new ArrayBuffer(1)]) };
  for (const [name, transfer] of Object.entries({ ...all, undefined })) all["transfer " + name] = { transfer };
  return all;
};
const idle = "data:text/javascript,onmessage=()=>{}", web = new Worker(idle);
const ways = {
  port: (list, value = 1) => new MessageChannel().port1.postMessage(value, list),
  web: (list, value = 1) => web.postMessage(value, list),
  clone: (list, value = 1) => structuredClone(value, { transfer: list }),
  start: (list, value = 1) => new Worker(idle, { transferList: list, data: value }).terminate(),
};
for (const [way, send] of Object.entries(ways)) {
  for (const name in lists()) console.log(way, name, tried(() => send(lists()[name])));
  for (const first in entries()) {
    console.log(way, first, tried(() => send(entries()[first])), "|", tried(() => send(entries()[first], () => {})));
    console.log("  then", Object.keys(entries()).map(second => tried(() => send([...entries()[first], ...entries()[second]])).split(" ").slice(-2).join(" ")).join(", "));
  }
}
for (const first in entries()) {
  const { port1 } = new MessageChannel();
  console.log("itself", first, tried(() => port1.postMessage(1, [...entries()[first], port1])), "|", tried(() => port1.postMessage(1, [port1, ...entries()[first]])));
}
web.terminate();
for (const each of [[], new Map(), new Date(0), /a/, new Error("a"), Object(1), new ArrayBuffer(1), new Uint8Array(1), new MessageChannel().port1]) {
  threads.markAsUncloneable(each);
  console.log(tried(() => typeof structuredClone(each)), "|", tried(() => ways.port([], each)), "|", tried(() => typeof require("bun:jsc").serialize(each)), "|", tried(() => ways.port([each], each)));
}

const { port1, port2 } = new MessageChannel();
console.log(tried(() => structuredClone({ port1 })), "|", tried(() => performance.mark("a", { detail: port1 })), "|", tried(() => threads.receiveMessageOnPort(entries().heir[0])));
console.log(structuredClone([port1, port2], { transfer: [port1, port2] }).map(each => [port1, port2].indexOf(each)));
port1.onmessage = ({ data }) => {
  console.log(data);
  port1.close();
  const text = `const tried = ${tried}, entries = ${entries}, lists = ${lists}, all = { ...lists(), ...entries() };
    postMessage(["onmessageerror" in globalThis, ...Object.keys(all).map(name => name + " " + tried(() => postMessage(0, all[name])))].join("\\n"));`;
  const inside = new Worker("data:text/javascript," + encodeURIComponent(text));
  inside.onmessage = e => e.data && (console.log(e.data), process.exit());
};
port2.postMessage("it still hears");
