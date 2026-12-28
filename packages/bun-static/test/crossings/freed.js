// Nothing keeps what has been serialized, whether or not it has crossed in one piece.
import v8 from "node:v8";

function serialized(extra) {
  const data = { rows: [{ id: 1 }], bytes: Buffer.alloc(8), extra };
  v8.serialize(data);
  return [new WeakRef(data), new WeakRef(data.bytes)];
}
for (const extra of [1, new Error("a")]) {
  // A stale word may keep one of them.
  let freed = 0;
  for (let round = 0; round < 5; round++) {
    const refs = serialized(extra);
    for (let n = 0; n < 3; n++) (await new Promise(resolve => setImmediate(resolve)), Bun.gc(true));
    freed += refs.every(ref => !ref.deref());
  }
  console.log(freed > 0);
}
