// A text that readFileSync reads into the view under `buffer` of its options is evaluated as the call answers it: the call fills the view, and calls a function that is there.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "parts-read-beside-the-code-are-joined-and-compiled", "parts", "measure.js");
const view = Buffer.alloc(4096);
const text = fs.readFileSync(file, { encoding: "utf8", buffer: view });
let asked = 0;
const again = fs.readFileSync(file, { encoding: "utf8", buffer: size => ((asked += size), Buffer.alloc(size)) });
console.log(text === again, asked === Buffer.byteLength(text), view.toString("utf8", 0, asked) === text);
const out = {};
new Function("out", text + "\nout.kind = typeof measure;")(out);
console.log(out.kind);
try {
  new Function(fs.readFileSync(file, { encoding: "utf8", buffer: Buffer.alloc(1) }))();
} catch (error) {
  console.log(error.code);
}
