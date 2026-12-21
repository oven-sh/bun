// What was using a buffer when that was detached must not touch the buffers that are made afterwards.
import { openSync, readFileSync, rmSync, write } from "node:fs";

const early = new Uint8Array(40_000).fill(1);
const earlyPart = early.subarray(20_000);
const sizes = [304, 4000, 40_000, 400_000].map(size => size + 8 * process.argv.length);

const others = [];
function reuse(size) {
  Bun.gc(true);
  for (let n = 0; n < 12; n++) others.push(new Uint8Array(size).fill(7));
}
const areIntact = () => others.splice(0).every(bytes => Buffer.compare(bytes, Buffer.alloc(bytes.length, 7)) === 0);
const DETACHERS = {
  moved: buffer => buffer.transfer(),
  movedTwice: buffer => buffer.transfer().transfer(0),
  emptied: buffer => buffer.transfer(0),
  cloned: buffer => structuredClone(buffer, { transfer: [buffer] }),
};
const number = f => ({ valueOf: () => (f(), 2) });
const USES = {
  sort: (view, f) => view.sort((a, b) => (f(), a - b)),
  fill: (view, f) => view.fill(3, number(f)),
  set: (view, f) => view.set([1, number(f), 3, 4]),
  copyWithin: (view, f) => view.copyWithin(0, number(f)),
  map: (view, f) => view.map(x => (f(), x)),
  slice: (view, f) => view.slice(number(f)),
  store: (view, f) => void (view[5] = number(f)),
  loop(view, f) {
    for (let n = 0, { length } = view; n < length; n++) view[n] = n === 9 ? (f(), 4) : 5;
  },
};

for (const size of sizes)
  for (const [how, detach] of Object.entries(DETACHERS)) {
    for (const [name, use] of Object.entries(USES)) {
      const view = new Uint8Array(new ArrayBuffer(size), size - 64).fill(1);
      let result;
      try {
        result = use(view, () => view.buffer.detached || (detach(view.buffer), reuse(size)));
      } catch {}
      const hasOthers = !!result?.length && result.includes(7);
      console.log(how, name, view.length, view.byteOffset, view.buffer.byteLength, hasOthers, areIntact());
    }
    const buffer = new Uint8Array(size).fill(9).buffer;
    const next = detach(buffer);
    reuse(size);
    console.log(how, buffer.detached, new Uint8Array(next).includes(7), areIntact());
  }

for (const detach of Object.values(DETACHERS)) {
  const view = new Uint16Array(new ArrayBuffer(sizes[1]), 64);
  function Species(buffer, offset, count) {
    return (console.log(offset, count), new Uint16Array(count));
  }
  view.constructor = { [Symbol.species]: Species };
  (detach(view.buffer), view.subarray(1));
}

early.buffer.transfer();
reuse(40_000);
early[0] = earlyPart[0] = 1;
console.log(early.length, earlyPart.length, early.buffer.detached, areIntact());

const path = `written-${process.pid}`;
const written = new Uint8Array(4 << 20).fill(1);
await new Promise(resolve => {
  write(openSync(path, "w"), written, resolve);
  written.buffer.transfer(0);
  reuse(4 << 20);
});
console.log(readFileSync(path).includes(7), areIntact());
rmSync(path);
