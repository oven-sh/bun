import fs, { existsSync, readFileSync as read, statSync } from "node:fs";
import * as namespace from "node:fs";
import buffer, { isUtf8 } from "node:buffer";
import os, { hostname, tmpdir } from "node:os";
import path, { basename, join, sep } from "node:path";
import { inspect } from "node:util";
import * as module from "node:module";

const { syncBuiltinESMExports } = module;
const original = { ...fs };
const say = (...values) => console.log(...values);
const ask = () => existsSync("/");

// Nothing is stored yet.
syncBuiltinESMExports();
say(ask(), existsSync === original.existsSync, namespace.existsSync === existsSync, join("a", "b") === "a" + sep + "b");

// An import keeps its value until the call.
fs.existsSync = () => "replaced";
say(ask(), existsSync === original.existsSync, namespace.existsSync === existsSync);
say(syncBuiltinESMExports());
say(ask(), namespace.existsSync("/"), (await import("node:fs")).existsSync("/"));

// In a loop, each turn sees the store of the turn before.
const seen = [];
for (let i = 0; i < 4; i++) {
  seen.push(existsSync("/"));
  fs.existsSync = () => i;
  syncBuiltinESMExports();
}
say(seen.join());
fs.existsSync = original.existsSync;
syncBuiltinESMExports();
say(ask(), existsSync === original.existsSync);

// A key and an object that only the run knows.
const patch = (object, name, value) => {
  object[name] = value;
};
patch(path, ["base", "name"].join(""), () => "patched");
patch(os, "hostname", () => "host");
syncBuiltinESMExports();
say(basename("/a/b"), hostname(), typeof tmpdir(), join("a", "b") === "a" + sep + "b");

// A native module, a getter, a deleted member and one that throws.
buffer.isUtf8 = () => "buffer";
let calls = 0;
Object.defineProperty(fs, "readFileSync", { get: () => (calls++, () => "got"), configurable: true });
delete fs.statSync;
say(typeof statSync);
syncBuiltinESMExports();
say(isUtf8(), read(), calls > 0, typeof statSync);
Object.defineProperty(fs, "existsSync", {
  get() {
    throw new Error("not for you");
  },
  configurable: true,
});
try {
  syncBuiltinESMExports();
} catch (error) {
  say(error.message, typeof existsSync);
}
say(inspect({ a: 1 }));
