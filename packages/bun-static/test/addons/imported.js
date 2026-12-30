// Only the addon keeps this from being closed.
import { dlopen } from "node:process";

const loaded = { exports: {} };
dlopen(loaded, process.argv[2]);
const bytes = new Uint8Array(1);
console.log(loaded.exports.label(bytes), bytes.label);
