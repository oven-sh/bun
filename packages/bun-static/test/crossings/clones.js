// Inference can do this one.
import v8 from "node:v8";

const shared = { n: 1 };
const rows = Array.from({ length: 3000 }, (_, id) => ({ id, tags: ["a", "☃" + id], inner: { x: id / 4 } }));
const copy = v8.deserialize(v8.serialize({ rows }));
console.log(JSON.stringify(copy) === JSON.stringify({ rows }), JSON.stringify([copy], null, 2).length);
const twice = v8.deserialize(v8.serialize([shared, { shared, at: new Date(4), bytes: Buffer.from("a") }]));
console.log(twice[0] === twice[1].shared, JSON.stringify(twice));
console.log(v8.deserialize(v8.serialize({ list: [Buffer.from("b")], at: new Date(6) })));
const { port1, port2 } = new MessageChannel();
port2.onmessage = event => (console.log(JSON.stringify(event.data) === JSON.stringify(rows)), port2.close());
port1.postMessage(rows);
