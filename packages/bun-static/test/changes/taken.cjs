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
require("node:fs").writeFileSync(file, "Object.assign(require('http').STATUS_CODES, { 200: 'Fine', 499: 'Gone' })");
require(file);
console.log(http.STATUS_CODES[200], http.STATUS_CODES[499]);

run("Object.freeze(Set.prototype), Object.freeze(globalThis), 0");
console.log(Object.isFrozen(Set.prototype), Object.isFrozen(globalThis));
run("Object.freeze(Math), Object.seal(require('querystring')), Object.preventExtensions(require('fs'))");
for (const o of [Math, require("node:querystring"), require("node:fs")])
  console.log(Object.isFrozen(o), Object.isSealed(o), Reflect.set(o, "added", 1), o.added);
console.log(Math.max(1, 2), typeof require("node:fs").ReadStream, require("node:fs").existsSync(file));
