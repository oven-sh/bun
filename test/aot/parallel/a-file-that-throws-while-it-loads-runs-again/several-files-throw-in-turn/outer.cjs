(globalThis.log ||= []).push("outer");
const done = require("./done.cjs");
const inner = require("./inner.cjs");
if (globalThis.attempt === 2) throw new Error("outer");
const words = ["outer", globalThis.attempt];
exports.text = () => words.join(" ") + inner.value();
exports.inner = inner;
exports.done = done;
