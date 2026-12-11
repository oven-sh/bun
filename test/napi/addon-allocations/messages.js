// bun messages.js
// The finalizer of an external string belongs to the thread that has made it, so what another thread can get is a copy.
const addon = require(process.env.ADDON);
const { MessageChannel, receiveMessageOnPort } = require("worker_threads");

const { port1, port2 } = new MessageChannel();
const places = [
  [it => it, it => it],
  [it => [it], it => it[0]],
  [it => ({ it }), it => it.it],
  [it => ({ nested: [it] }), it => it.nested[0]],
  [it => new Set([it]), it => [...it][0]],
];

// From 256 bytes on a message shares what it can.
const lengths = [127, 128, 255, 256, 4096];

function send() {
  for (let round = 0; round < 100; round++) {
    for (const [make] of places) {
      port1.postMessage(make(addon.createExternalLatin1String(lengths[round % 5])));
      port1.postMessage(make(addon.createExternalUTF16String(lengths[round % 5])));
    }
  }
}

send();
const received = Array.from({ length: 1000 }, (_, i) => places[(i >> 1) % 5][1](receiveMessageOnPort(port2).message));

// Other strings are shared as ever.
const text = new TextDecoder().decode(Buffer.alloc(4 << 20, "\u00e9"));
const before = process.memoryUsage.rss();
for (let i = 0; i < 50; i++) port1.postMessage(text);
const grownMiB = (process.memoryUsage.rss() - before) >> 20;
port1.close();
for (let i = 0; i < 50 && addon.countBlocksOnLoan() > 0; i++) {
  Bun.gc(true);
  await new Promise(resolve => setImmediate(resolve));
}
console.log(
  JSON.stringify({
    intact: received.filter((it, i) => /^[a-z]+$/.test(it) && it.length === lengths[((i / 10) | 0) % 5]).length,
    blocksOnLoan: addon.countBlocksOnLoan(),
    grownMiB,
  }),
);
