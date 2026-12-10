// bun names.js
// The engine remembers the last string that was used as a name, which can be all that is left of it.
const addon = require(process.env.ADDON);
const { serialize, deserialize } = require("bun:jsc");

const bytes = Buffer.from(serialize({ [Buffer.alloc(200, "a").toString()]: 1 }));
const object = {};
const useAsName = () => void object[addon.createExternalLatin1String(300)];
const nextTurn = () => new Promise(resolve => setImmediate(resolve));

let interrupted = 0;
for (let round = 0; round < 20; round++) {
  bytes.write(String(round).padStart(4), 20);
  for (const call of [() => deserialize(bytes), () => object[Buffer.alloc(200, String(round)).toString()]]) {
    useAsName();
    await nextTurn();
    Bun.gc(true);
    await nextTurn();
    const before = addon.countBlocksOnLoan();
    call();
    interrupted += before - addon.countBlocksOnLoan();
  }
}
Bun.gc(true);
await nextTurn();
console.log(JSON.stringify({ interrupted, blocksOnLoan: addon.countBlocksOnLoan() }));
