// The comment leaves the text to the engine.
const holder = require("node:vm").runInThisContext("/* bun:jsc */ n => ({ text: '' + n })");

const holders = Array.from({ length: +process.argv[2] }, (_, n) => holder(n));
// 4 MB each.
for (const each of holders) for (let n = 0; n < 4000; n++) each.text += "x".repeat(1000);
console.log(holders.map(({ text }) => text.length).join());
