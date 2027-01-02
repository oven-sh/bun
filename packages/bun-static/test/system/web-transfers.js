import fs from "node:fs";
import { tmpdir } from "node:os";
import { checkpoint } from "./common.js";
import { outcomes, turn } from "./peers/outcomes.js";

const filled = size => new Uint8Array(size).map((_, n) => n % 251);
const early = filled(70000);
const [sender, receiver] = [new BroadcastChannel("a"), new BroadcastChannel("a")];
const heard = [];
const allHeard = new Promise(resolve => (receiver.onmessage = ({ data }) => heard.push(data) === 3 && resolve(heard)));
(sender.postMessage(1), sender.postMessage(2));
checkpoint();
sender.postMessage(3);

function litter() {
  for (let n = 0; n < 50; n++) new Uint8Array(70000).fill(255);
  Bun.gc(true);
}
const formOf = body =>
  new Response(body, { headers: { "content-type": "application/x-www-form-urlencoded" } }).formData();
await outcomes({
  "messages keep their order": async () => [await allHeard, sender.close(), receiver.close()],
  "each transfer empties the views that have been made since the last"() {
    const buffers = [early.buffer, filled(300).buffer, filled(10).buffer, new ArrayBuffer(5000)];
    const [views, others, kept] = [buffers.map(() => []), [], filled(1000)];
    let left = 0;
    for (let round = 0; round < 60; round++) {
      buffers.forEach((buffer, n) => views[n].push(new Uint8Array(buffer, 2).subarray(1), new Int16Array(buffer)));
      for (let n = 0; n < 500; n++) others.push(kept.subarray(n, n + 1));
      const n = (round * round + (round >> 2)) % buffers.length;
      buffers[n] = round % 7 ? buffers[n].transfer() : buffers[n].transfer(buffers[n].byteLength + 2);
      for (const view of views[n]) left += view.length;
    }
    const before = others.filter(view => view.length).length;
    kept.buffer.transfer();
    litter();
    const starts = buffers.map(buffer => [buffer.byteLength, ...new Uint8Array(buffer, 0, 4)]);
    return [left, early.length, before, others.some(view => view.length), starts];
  },
  "the bytes outlive their first buffer"() {
    let { buffer } = filled(70000);
    for (let n = 0; n < 6; n++) ((buffer = buffer.transfer()), litter());
    return Buffer.from(buffer).equals(filled(70000));
  },
  "a large buffer moves with its views"() {
    const [large, small] = [filled(70000), filled(8)];
    const views = [large.subarray(5, 8), new DataView(large.buffer, 4, 2), new Uint32Array(large.buffer, 8, 1)];
    const given = { large, small, views, map: new Map([[large.buffer, large]]), error: new RangeError("a") };
    const copy = structuredClone((given.self = given), { transfer: [small.buffer, large.buffer] });
    const { buffer } = copy.large;
    return [
      [large.length, small.length, views[0].length, copy.large.length, [...copy.small], `${copy.error}`],
      [copy.self === copy, copy.map.get(buffer) === copy.large, [...copy.views[0]], copy.views[1].getUint16(0)],
      copy.views.map(view => [view.buffer === buffer, view.byteOffset, view.byteLength]),
    ];
  },
  "it stays if the rest is refused"() {
    const large = filled(70000);
    try {
      structuredClone([large, Symbol()], { transfer: [large.buffer] });
    } catch (error) {
      return [error.name, large.length];
    }
  },
  async "it moves beside a port"() {
    const [outer, inner, large] = [new MessageChannel(), new MessageChannel(), filled(70000)];
    outer.port1.postMessage([large, inner.port1], [large.buffer, inner.port1]);
    const { data, ports } = await new Promise(resolve => (outer.port2.onmessage = resolve));
    return [large.length, data[0].length, data[0][300], data[1] === ports[0], outer.port2.close(), ports[0].close()];
  },
  async "a reader fills one buffer"() {
    let [buffer, at] = [new ArrayBuffer(2 ** 20), 0];
    const pull = controller => controller.enqueue(new Uint8Array(4096).fill(at / 4096));
    const reader = new ReadableStream({ type: "bytes", pull }).getReader({ mode: "byob" });
    while (at < buffer.byteLength) {
      const { value } = await reader.read(new Uint8Array(buffer, at));
      [buffer, at] = [value.buffer, at + value.length + buffer.byteLength];
    }
    return new Uint8Array(buffer).every((byte, n) => byte === n >> 12);
  },
  "arrays with more than elements": () =>
    [
      [1, 2, 3, {}, "a"],
      [1, 2, , 4, undefined],
      Object.assign([1, 2, 3, 4], { a: 5, 4e9: 6 }),
      Object.defineProperty([1, 2, 3, 4], 1, { enumerable: false }),
      Object.defineProperty([1, 2, 3, 4], 1, { get: () => 5 }),
      Object.freeze([1, 2, 3, 4]),
      /(a)(b)(?<c>c)/.exec("abc"),
    ].map(list => Object.entries(structuredClone(list))),
  "an error of UTF-16 keeps half of a unit"() {
    const decoder = new TextDecoder("utf-16be", { fatal: true });
    try {
      decoder.decode(new Uint8Array([0xdc, 0, 0]), { stream: true });
    } catch (error) {
      return [error.code, decoder.decode(new Uint8Array([97, 0, 98]))];
    }
  },
  "a refusal has a stack"() {
    try {
      structuredClone(() => {});
    } catch (error) {
      return [typeof error.stack, error.stack.includes("@"), Object.keys(error)];
    }
  },
  async "a write that is under way keeps its bytes"() {
    const [bytes, path] = [Buffer.alloc(2e7, 1), `${tmpdir()}/web-transfers-${process.pid}`];
    const fd = fs.openSync(path, "w");
    const written = new Promise(resolve => fs.write(fd, bytes, resolve));
    new Uint8Array(bytes.buffer.transfer()).fill(2, -10);
    await written;
    const last = fs.readFileSync(path).at(-1);
    return (fs.closeSync(fd), fs.unlinkSync(path), last);
  },
  "a sink joins chunks of any size"() {
    const sink = new Bun.ArrayBufferSink();
    sink.start({ stream: true, asUint8Array: true });
    return [[], [1, 70], [2 ** 22], [2 ** 22, 1], [3, 5e6, 2, 3e6, 3e6, 9e6], [5]].map(sizes => {
      sizes.forEach((size, n) => sink.write(n % 3 === 1 ? "é".repeat(size) : Buffer.alloc(size, `${n}ab`)));
      const bytes = sink.flush();
      return [bytes.length, bytes.buffer.byteLength, Bun.hash.crc32(bytes)];
    });
  },
  "the keys of a cloned error": () => Reflect.ownKeys(structuredClone(new RangeError("a"))),
  "an iterator is not cloned": () => structuredClone(new FormData().keys()),
  "a view needs no prototype": () => structuredClone(Object.setPrototypeOf(filled(2), Object.prototype)).length,
  async "a long form"() {
    const form = await formOf(Array.from({ length: 20000 }, (_, n) => `\ufeffk${n % 7000}=é${n}`).join("&"));
    const name = n => `\ufeffk${n}`;
    const look = () => Array.from({ length: 200 }, (_, n) => form.getAll(name(n % 5)).join()).slice(-5);
    return [
      [form.length, form.get("k0"), look()],
      [form.append(name(1), "a"), form.set("b", "c"), form.set("b", "d"), form.getAll("b"), look()],
      [form.set(name(2), "e"), look(), form.delete(name(3)), form.has(name(3)), look(), form.length],
    ];
  },
  "another name of UTF-8": () =>
    [[0xef, 0xbb, 0xbf, 97], [97, 0xe2, 0x82], [0xf0, 0x80, 98], []].map(bytes =>
      new TextDecoder("UTF8").decode(new Uint8Array(bytes)),
    ),
});
await turn();
