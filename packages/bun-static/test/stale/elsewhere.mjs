// The heap is small, but what it holds of the engine is not.
import { readFileSync } from "node:fs";

// The build makes these, so they are in the image.
const gauges = Array.from({ length: 256 }, () => ({ level: 0.5, note: [""] }));
function pointAtHeap() {
  const maps = readFileSync("/proc/self/maps", "utf8").split("\n");
  const start = maps.map(line => (line.includes(" rw") ? parseInt(line, 16) : 0)).find(at => at > 0x5d800000);
  const bytes = new DataView(new ArrayBuffer(8));
  gauges.forEach((gauge, page) => {
    // The low half of the number is the address of a page, and the note has the collector read its card.
    bytes.setUint32(0, 0x40000000);
    bytes.setUint32(4, start + 8192 * page);
    gauge.level = bytes.getFloat64(0);
    gauge.note = maps;
  });
}
let list;
function dropList() {
  const target = { blob: new Blob(new Array(2000).fill("x".repeat(10000))) };
  for (let n = 0; n < 20000; n++) list = { target, next: list };
  list = undefined;
  return new WeakRef(target);
}

setTimeout(() => {
  const weak = dropList();
  pointAtHeap();
  setTimeout(() => {
    Bun.gc(true);
    console.log(!weak.deref(), gauges.filter(gauge => gauge.level > 2 && gauge.note.length > 1).length);
  });
});
