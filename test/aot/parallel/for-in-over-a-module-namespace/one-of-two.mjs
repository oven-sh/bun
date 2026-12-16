import * as net from "node:net";
import * as zlib from "node:zlib";

let count = 0;
for (const namespace of [net, zlib]) for (const name in namespace) if (name) count++;
console.log(count > 20);
