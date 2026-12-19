// Passes in Node.js too. The first store to Module._load is of the kind that argv[2] names.
const assert = require("node:assert");
const { tracingChannel } = require("node:diagnostics_channel");
const Module = require("node:module");
const { join } = require("node:path");
const { mock } = require("node:test");

const local = Module.createRequire(join(process.cwd(), "main.cjs"));
const original = Module._load;
const calls = [];
function hook(request, parent, isMain) {
  assert.strictEqual(this, Module);
  assert.strictEqual(isMain, false);
  calls.push(request);
  return request === "virtual" ? parent : original.call(this, request, parent, isMain);
}
const stores = {
  assign: () => (Module._load = hook),
  define: () => Object.defineProperty(Module, "_load", { value: hook }),
  proxy: () => (new Proxy(Module, {})._load = hook),
  mock: () => mock.method(Module, "_load", hook),
};
stores[process.argv[2]]();

assert.strictEqual(require("virtual"), module);
assert.strictEqual(module.require("virtual"), module);
assert.strictEqual(require("path").join, join);
assert.strictEqual(local("./outer.cjs"), "inner");
assert.strictEqual(local("./outer.cjs"), "inner");
assert.throws(() => local("./missing.cjs"), { code: "MODULE_NOT_FOUND" });
assert.throws(() => local(1), { code: "ERR_INVALID_ARG_TYPE" });
assert.strictEqual(original("node:path", null).join, join);
assert.strictEqual(calls.splice(0).join(), "virtual,virtual,path,./outer.cjs,./inner.cjs,./outer.cjs,./missing.cjs");

const { _resolveFilename } = Module;
const { require: prototypeRequire } = Module.prototype;
const subscriber = { start: () => calls.push("start"), end: () => calls.push("end") };
Module._resolveFilename = (...args) => calls.push("resolve") && _resolveFilename.apply(Module, args);
Module.prototype.require = function (id) {
  calls.push("require");
  return prototypeRequire.call(this, id);
};
tracingChannel("module.require").subscribe(subscriber);
local("./other.cjs");
tracingChannel("module.require").unsubscribe(subscriber);
Module._resolveFilename = _resolveFilename;
Module.prototype.require = prototypeRequire;
require("virtual");
assert.strictEqual(calls.splice(0).join(), "require,start,./other.cjs,resolve,end,virtual");

if (process.isBun) assert.strictEqual(local("./text.cjs", { type: "text" }).default, "not code");

Module._load = original;
assert.strictEqual(local("./inner.cjs"), "inner");
assert.deepStrictEqual(calls, []);

mock.module(require("node:url").pathToFileURL("inner.cjs").href, { defaultExport: "mocked" });
assert.strictEqual(local("./inner.cjs"), "mocked");
console.log("ok");
