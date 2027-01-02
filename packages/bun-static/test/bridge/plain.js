// Data that goes to the engine at once.

import v8 from "node:v8";

const one = process.argv.length - 1;
const shared = { n: one };
const holes = [one, , 3];
const [inner, last] = [() => [2, { 0: "zero", deep: null }], { root: null }];
const list = [shared, [one, inner()], last];
const root = { a: { shared }, list, holes };
last.root = root;
const show = x => console.log(`${Bun.inspect(x)} ${Bun.hash.crc32(v8.serialize(x))}`);
show(root);

list.pop();
list[0] = inner();
show(root);

const hidden = Object.defineProperty({ shown: one }, "hidden", { value: 2 });
(show({ hidden }), show(hidden), show(JSON.parse(`{"a":{"__proto__":${one},"constructor":2}}`)));

const long = [];
for (let n = 0; n < 3e5; n++) long.push(n * one);
show({ long });
