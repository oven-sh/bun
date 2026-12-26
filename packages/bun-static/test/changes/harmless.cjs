// None of this concerns other code, or gets a warning.
const fs = require("node:fs");
const vm = require("node:vm");

const { hypot } = Math;
Math.hypot = () => 1;
const script = new vm.Script("Object.freeze(Object.prototype);\nMath.hypot(3, 4)" + process.argv.slice(9));
console.log(script.runInContext(vm.createContext({})));
process.removeAllListeners("warning");
const context = vm.createContext({});
const inContext = new vm.SourceTextModule("globalThis.result = Math.hypot(3, 4)", { context });
(inContext.linkRequests([]), inContext.instantiate(), inContext.evaluate());
console.log(context.result);
Math.hypot = hypot;

const file = process.argv[2] + ".cjs";
fs.writeFileSync(file, "exports.text = 'Object.freeze(Object.prototype);'");
console.log(require(file).text);

const run = require(process.argv[2]);
const read = run("const fs = require('fs'); () => fs.added");
const readKey = run("const fs = require('fs'); key => fs[key]");
const d = Object.getOwnPropertyDescriptor(fs.Dir.prototype, "path");
Object.defineProperty(fs.Dir.prototype, "path", { value: 5 });
console.log(fs.Dir.prototype.path);
Object.defineProperty(fs.Dir.prototype, "path", d);

const closeSync = Object.getOwnPropertyDescriptor(fs.Dir.prototype, "closeSync");
delete fs.Dir.prototype.closeSync;
Object.defineProperty(fs.Dir.prototype, "closeSync", closeSync);
run("require('fs').opendirSync('/').closeSync()");

// A member that is made late cannot take the place of its getter.
(Object.freeze(require("node:tls")), Object.seal(require("node:http")));
run("require('tls'), 0");
console.log(require("node:https").createServer() instanceof require("node:tls").Server);
require("node:http").ServerResponse = 1;
console.log(require("node:http").ServerResponse);

Object.freeze(require("node:tty"));
run("require('tty').ReadStream.prototype, 0");
console.log(typeof require("node:tty").ReadStream.prototype.setRawMode);

// A new member is back once the function is.
const { statSync } = fs;
fs.statSync = () => {};
const own = Symbol();
fs[own] = () => 2;
console.log(readKey(own)());
fs.statSync = statSync;
fs.added = 1;
fs.statSync = () => {};
fs.statSync = statSync;
console.log(read());
