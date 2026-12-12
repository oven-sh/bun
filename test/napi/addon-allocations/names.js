// bun names.js
// The engine remembers the last string that was used as a name, which can be all that is left of it.
const addon = require(process.env.ADDON);
const { serialize, deserialize } = require("bun:jsc");
const { MessageChannel, receiveMessageOnPort } = require("worker_threads");

const { port1, port2 } = new MessageChannel();
const object = {};
const useAsName = () => void object[addon.createExternalLatin1String(300)];
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

let interrupted = 0;
for (let round = 0; round < 10; round++) {
  const bytes = Buffer.from(serialize({ [Buffer.alloc(200, "a").toString()]: 1 }));
  bytes.write(String(round).padStart(4), 20);
  port1.postMessage({ [Buffer.alloc(300, "b").toString() + round]: 1 });
  for (const read of [() => deserialize(bytes), () => receiveMessageOnPort(port2)]) {
    useAsName();
    await nextTurn();
    Bun.gc(true);
    await nextTurn();
    const before = addon.countBlocksOnLoan();
    read();
    interrupted += before - addon.countBlocksOnLoan();
  }
}
port1.close();

// The engine has its own string for one character, so this one goes back at once.
let calls = 0;
process.on("beforeExit", () => {
  const before = addon.countBlocksOnLoan();
  addon.createExternalLatin1String(1);
  if (++calls === 1) console.log(JSON.stringify({ interrupted, kept: addon.countBlocksOnLoan() - before }));
  else process.exit(1);
});
