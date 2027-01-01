// Bounded producer/consumer of large values with everybody blocking (main in join()). Memory must stay bounded.
import fs from "node:fs";
import { Channel, range, rounds } from "./lib/shared.ts";

const b = Buffer.alloc(1 << 20, 97),
  file = "large.txt";
const makers: Record<string, () => unknown> = {
  buf: () => Buffer.from(b),
  str: () => b.toString(),
  file: () => fs.readFileSync(file, "utf8"),
  blob: () => new Blob([b]),
  res: () => new Response(b),
  arr: () => new Array(1 << 17).fill(1.5),
  sab: () => new Uint8Array(new SharedArrayBuffer(1 << 20)).fill(1),
  rope: () => b.toString() + Math.random(),
};
for await (const r of rounds())
  for (const k in makers) {
    const ch = new Channel<unknown>(8);
    const cons = range(2).map(
      () =>
        new Thread(() => {
          for (let v; (v = ch.recvSync());) if (typeof v == "string") /a/.test(v);
        }),
    );
    for (let w = 0; w < 10; w++) {
      range(2)
        .map(
          () =>
            new Thread(() => {
              for (const i of range(10)) ch.sendSync(makers[k]());
            }),
        )
        .forEach(t => t.join());
    }
    ch.closeSync();
    cons.forEach(t => t.join());
  }
