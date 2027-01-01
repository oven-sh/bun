import assert from "node:assert/strict";
import { once } from "node:events";
import http2 from "node:http2";
import type { AddressInfo } from "node:net";
import { posix } from "node:path";
import { Worker } from "node:worker_threads";
import { spinFactor } from "./spins.cjs";

const steps = Number(process.env.STEPS);

/** Each function gets the same item at about the same time, on a thread of its own. The first runs on this one. */
function race<T>(items: T[], ...functions: ((item: T, index: number) => unknown)[]) {
  const arrivals = new Int32Array(new SharedArrayBuffer(4 * items.length));
  const run = (use: (typeof functions)[0]) =>
    items.forEach((item, i) => {
      Atomics.add(arrivals, i, 1);
      for (let spins = 0; spins < 2000 * spinFactor && Atomics.load(arrivals, i) < functions.length; spins++);
      use(item, i);
    });
  const threads = functions.slice(1).map(use => new Thread(run, use));
  run(functions[0]);
  for (const thread of threads) thread.join();
}

const narrow = (text: string) => Buffer.from(text, "latin1").toString("latin1");
const wide = (text: string) => Buffer.from(text, "utf16le").toString("utf16le");
const padding = Buffer.alloc(300, "p").toString();

const cases: Record<string, () => unknown> = {
  "native code reads a rope that another thread resolves"() {
    const makers = [
      (i: number) => `/${padding}/` + i,
      (i: number) => narrow(`./${padding}/${i}.`).slice(1, -1),
      (i: number) => wide(`./${padding}/${i}.`).slice(1, -1),
      (i: number) => narrow(`/${padding}/${i}`),
    ];
    const uses: ((text: string) => unknown)[] = [
      text => Buffer.from(new TextEncoder().encode(text)).toString(),
      text => Buffer.from(text).toString(),
      text => Buffer.byteLength(text),
      text => posix.basename(text),
      text => Bun.hash(text),
      text => new Blob([text]).size,
      text => structuredClone(text),
    ];
    const texts = Array.from({ length: steps }, (_, i) => makers[i % makers.length](i));
    const copies = texts.map((_, i) => narrow(`/${padding}/${i}`));
    // A third of the atoms are made of 16-bit strings.
    const keys = Object.fromEntries(copies.map((text, i) => [i % 3 ? narrow(text) : wide(text), i]));
    const reader = (shift: number) => (text: string, i: number) => {
      const use = uses[(i + shift) % uses.length];
      assert.equal(use(text), use(copies[i]));
    };
    race(texts, reader(0), reader(3), (text, i) => assert.equal(keys[text], i));
  },

  "an event type is the same in either width"() {
    for (const [first, second] of [
      [narrow, wide],
      [wide, narrow],
    ]) {
      const type = `type of ${first.name}`;
      const target = new EventTarget();
      let calls = 0;
      const listener = () => calls++;
      target.addEventListener(first(type), listener);
      target.dispatchEvent(new Event(second(type)));
      target.removeEventListener(second(type), listener);
      target.dispatchEvent(new Event(first(type)));
      assert.equal(calls, 1);
    }
  },

  // The client lowercases each name into one buffer, and looks that up as a property.
  async "a key does not keep the characters that native code has lent to a lookup"() {
    const received: object[] = [];
    const server = http2.createServer().on("stream", (stream, headers) => {
      received.push(headers);
      stream.respond({ ":status": 200 }, { endStream: true });
    });
    await once(server.listen(0, "127.0.0.1"), "listening");
    const client = http2.connect(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    for (let i = 0; i < 4; i++) await once(client.request({ [`X-Name-${i}`]: "value" }).resume(), "close");
    client.close();
    server.close();
    assert.equal(received.map(headers => Object.keys(headers).at(-1)).join(), "x-name-0,x-name-1,x-name-2,x-name-3");
  },

  async "a string goes to a Worker while another thread makes it a key"() {
    const worker = new Worker(
      `const { parentPort } = require("node:worker_threads");
       const object = {};
       parentPort.on("message", key => {
         if (key) object[key] = true;
         else parentPort.postMessage(Object.keys(object).filter(key => object[[...key].join("")]).length);
       });`,
      { eval: true },
    );
    const texts = Array.from({ length: steps }, (_, i) => narrow(padding + i));
    const object: Record<string, number> = {};
    race(
      texts,
      text => worker.postMessage(text),
      (text, i) => (object[text] = i),
    );
    worker.postMessage("");
    assert.deepEqual(await once(worker, "message"), [steps]);
    await worker.terminate();
    Bun.gc(true);
    texts.forEach((_, i) => assert.equal(object[padding + i], i));
  },
};

export const names = Object.keys(cases);

if (import.meta.main) {
  await cases[process.argv[2]]();
  console.log("done");
}
