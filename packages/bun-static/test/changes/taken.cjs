// The program sees what other code does to the members of globals, and what it freezes.
const { Database } = require("bun:sqlite");
const http = require("node:http");
const types = require("node:util/types");
const run = require(process.argv[2]);

// The program has only used the second of these by then.
new Intl.NumberFormat();
run("for (const C of [Bun.Glob, Intl.NumberFormat, require('bun:sqlite').Database]) C.prototype.added = () => C.name");
console.log(new Bun.Glob("*").added(), new Intl.NumberFormat().added(), new Database().added());
run("process.hrtime.bigint = () => 1n, require('util/types').isDate = () => 2");
console.log(process.hrtime.bigint(), types.isDate());
run("require('path/win32').added = crypto.subtle.digest = process.memoryUsage.rss = () => 3");
console.log(require("node:path").win32.added(), crypto.subtle.digest(), process.memoryUsage.rss());

// As when both have a copy of graceful-fs.
const queue = Symbol.for("graceful-fs.queue");
Object.defineProperty(require("node:fs"), queue, { get: () => [] });
run("queue => require('fs')[queue] || Object.defineProperty(require('fs'), queue, { get: () => [] })")(queue);

const file = process.argv[2] + ".cjs";
require("node:fs").writeFileSync(
  file,
  "Object.assign(require('http').STATUS_CODES, { 200: 'Fine', 499: 'Gone' }), require('http').METHODS.splice(3)",
);
require(file);
console.log(http.STATUS_CODES[200], http.STATUS_CODES[499], [...http.METHODS]);

run("Object.freeze(Math), Object.seal(JSON), Object.preventExtensions(Reflect)");
for (const o of [Math, JSON, Reflect])
  console.log(Object.isFrozen(o), Object.isSealed(o), Reflect.set(o, "added", 1), o.added);
console.log(Math.max(1, 2));
