import { readFile, writeFile } from "node:fs/promises";

const bytes = new Uint8Array(4096).fill(7);
const transfer = () => new Uint8Array(structuredClone(bytes.buffer, { transfer: [bytes.buffer] })).fill(1);
const written = writeFile("pipe", bytes);
transfer();
const length = bytes.length;
const [read] = await Promise.all([readFile("pipe"), written]);
transfer();
console.log(length, read.length, read[0], bytes.length);
