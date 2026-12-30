// The hash of a password is in memory that another thread is writing.
import { Worker } from "node:worker_threads";

function shared(text) {
  const bytes = new Uint8Array(new SharedArrayBuffer(8 + text.length), 8);
  return (bytes.set(Buffer.from(text)), bytes);
}
// Its version is refused, so each call only parses it.
const changing = shared("$argon2id$v=18$m=8,t=1,p=1$c2FsdHNhbHQ$aGFzaGhhc2hoYXNoaGFzaA");
const writer = `const hash = require("node:worker_threads").workerData;
  for (;;) Atomics.store(hash, 10, 0x80), Atomics.store(hash, 10, 0x76);`;
new Worker(writer, { eval: true, workerData: changing });
// Only the calls count during which that thread has run, but there may be a single core.
for (let changes = 0, last, end = Infinity; changes < 5000 && Date.now() < end;) {
  try {
    Bun.password.verifySync("password", changing);
  } catch {}
  if (last !== (last = Atomics.load(changing, 10)) && ++changes === 2) end = Date.now() + 2000;
}

const { buffer } = shared(Bun.password.hashSync("password", { algorithm: "bcrypt", cost: 4 }));
const views = [Uint8Array, Uint16Array, Float32Array, DataView].map(C => new C(buffer, 8));
for (const hash of [...views, Buffer.from(buffer, 8), buffer.slice(8), views[1].slice()])
  console.log(Bun.password.verifySync("password", hash), Bun.password.verifySync("other", hash));
process.exit();
